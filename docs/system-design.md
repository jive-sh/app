# System design

How `@jive-sh/app` is put together: the runtime, the code's shape, and the decisions that are expensive to
reverse. `docs/api.md` describes the interface; `docs/db-model.md` describes the data. This describes the
machine.

## What the system is for

Jive holds credentials for external systems — git hosts, package registries, task boards, messaging
servers — so that people, agents and CI pipelines can act on those systems without holding the credentials
themselves. The whole design follows from one consequence of that: **this service is a credential store that
executes third-party code**, so every boundary is drawn around that fact.

## Runtime

One Cloudflare Worker serves everything on one origin.

```
                     ┌──────────────────────────────────────────┐
  browser ─────────▶ │  Cloudflare Worker                       │
                     │                                          │
                     │   /api/*   →  Effect HttpApi router      │
                     │   /*       →  static assets (built SPA)  │
                     └───────┬──────────────────┬───────────────┘
                             │                  │
                     ┌───────▼──────┐   ┌───────▼────────┐
                     │  D1 (SQLite) │   │  Workers KV    │
                     │  durable     │   │  expiring      │
                     └──────────────┘   └────────────────┘
```

- **`run_worker_first: ["/api/*"]`** routes the API to the Worker ahead of the asset layer, so page routes
  and API routes cannot collide. Everything else falls through to the built client, with
  `not_found_handling: "single-page-application"`.
- **Same origin for client and API.** No CORS, and — more importantly — a WebAuthn relying party is a
  domain. A separate API host would mean passkeys bound to a domain the client is not served from.
- **D1** holds accounts, projects, integrations, connections, sessions and grants.
- **KV** holds WebAuthn challenges and nothing else. Its writes are eventually consistent between regions,
  so nothing stored there grants authority — it only retires a challenge that has already been spent, where
  a stale read costs a failed ceremony rather than an accepted one.

## Code layout

```
src/
  api/              the HTTP surface
    contract.ts     the HttpApi definition, the vocabulary, the statement builders — ships to clients
    middleware.ts   resolves the bearer token into `Caller`
    handlers/       one file per group, plus shared authority checks
  modules/          the service layer, one folder per module
  server/           composition roots: module wiring, the web handler
  bindings.ts       the only description of Cloudflare's runtime surface
  testing/          in-process bindings, a fake authenticator, the test harness
  pages/            the client, react-native components rendered through react-native-web
  static/           served as-is
  scripts/          build, deploy, dev, and the generators
dist/               every derivable artifact: wrangler.jsonc, the shell, the entries, the Vite config
```

Two rules keep this stable.

**`src/api/contract.ts` is standalone.** It imports nothing from the server, because the published
`@jive-sh/app-client` package is that file plus a generated client. Modules import *from* it — `ActorKind`,
`ProjectRole`, `Grant` — so the wire vocabulary has one definition rather than two that drift.

**Anything derivable is generated into `dist`,** not checked in: the Worker configuration, the app shell,
the client and Worker entries, the Vite config. The Worker entry is four lines, because the handler and the
layer it runs over both live in `src`, where they are typechecked and tested.

## The service layer

Services follow the monorepo's `effective-modules` pattern: an `interface.ts` naming the capability, an
`impl.ts` implementing it, and a tag registry in `src/modules/index.ts`.

```
Bindings ──┬── SqlDriver ── Database ──┬── Accounts
           ├── KeyValue ───────────────┤   Projects
           ├── Secrets ────────────────┤   Integrations ── Crypto, Secrets
           └── (Crypto, no deps) ──────┴── Sessions ────── Crypto
                                           Challenges ──── KeyValue, Crypto
                                           WebAuthn ────── Secrets
```

**`Bindings` is the only module that knows how the runtime hands over its environment.** It reads
`cloudflare:workers`, which exposes the environment ambiently and saves threading `env` from `fetch` through
every layer — an isolate's bindings do not change between requests, so there is nothing per-request to
carry. Everything else takes the environment from this module.

That one indirection is what makes the tests honest. `src/testing/bindings.ts` implements the same
`D1Database` and `KVNamespace` interfaces over `bun:sqlite` and a `Map`, so **the SQL and key-value modules
under test are the ones that run in production** — only what sits behind them changes. `src/bindings.ts`
declares that surface structurally and narrowly, rather than depending on the full Workers type package,
which is also what keeps the fakes small enough to be obviously correct.

`WebAuthn` is the single exception: `modulesLayer` takes it as a parameter, because a real ceremony needs an
authenticator and a person to touch it. `src/testing/webauthn.ts` substitutes one that verifies nothing —
deliberately, since what is worth testing around it is everything else.

Two of effect-qb's rough edges are worked around in `src/modules/database/schema.ts` rather than spread
through the code. A composite primary key can only be declared with `Table.Class`, which `innerJoin` rejects,
so each table is declared as a class and `Table.alias(Class, "<its own name>")` is what queries use — the
rendered SQL is unchanged. And `createTable`/`createIndex` do not accept the class form although they render
it correctly, so `MIGRATION` is the only place that casts.

**`Database` wraps effect-qb.** The executor owns rendering and row decoding; the SQL driver owns talking to
D1. Query plans are built from `src/modules/database/schema.ts`, so no application code writes a statement
or reads an untyped row. Errors flatten to one `DatabaseError` on the way out: which SQL failed belongs in a
log, not in a caller's error channel where it would invite handlers to branch on database internals.

## Hostnames and routing

`jive.app-cloudflare.domains` names a `website` and an `api` host, which may be equal. They reach the Worker
as the `WEBSITE_DOMAIN` and `API_DOMAIN` vars rather than being compiled in, because one artifact is built and
deployed to several environments and they do not share a hostname. The WebAuthn relying party is derived from
`WEBSITE_DOMAIN` rather than configured, since a passkey is bound to the domain of the page that created it —
two settings could only disagree.

The Worker sees every request (`run_worker_first: true`) and serves the client itself through the `ASSETS`
binding. It has to: whether a request is for the API can depend on the Host, and asset routing cannot be made
host-conditional. A request is for the API if it arrives on the API host, or if its path is under `/api` on
any host — the second clause is what lets the browser client call `/api` relative to its own page and never
be cross-origin. Cross-origin headers are added only on the API host.

## Request lifecycle

```
Request
  └─ HttpRouter               matches, decodes params and payload against the contract
      └─ Authenticated        hashes the bearer token, resolves a session in one join, provides `Caller`
          └─ handler          requireProject / requireOwner / requireStepUp, then module calls
              └─ modules      effect-qb plans → SqlDriver → D1
```

Resolving a session is a single query joining the session to the account that issued it **and** to that
account's membership of the session's project. The membership join is load-bearing: removing someone from a
project immediately stops every agent and pipeline token they minted inside it from resolving, with no
sweep to run.

Errors are divided once, in `src/api/handlers/shared.ts`. Infrastructure failures — `DatabaseError`,
`SqlError`, `KeyValueError`, `CryptoError`, `MissingSecret` — become defects and a 500. Everything else is
part of the endpoint's declared error set. The consequence worth noting: adding a database call to a handler
can never silently widen what the API says it can return.

## Cryptography

All Web Crypto, so one implementation runs on Workers and in tests.

| Thing | How |
| --- | --- |
| Session token | 32 random bytes, base64url, prefixed `jive_`. Stored as hex SHA-256. |
| Challenge | 32 random bytes, base64url. Stored under *its own digest*, so the store never holds the value a client presents. |
| Connection payload | AES-256-GCM, `<nonce>.<ciphertext>` base64url, nonce fresh per message. |
| Digest comparison | Constant-time over the hashes. |

One encoding detail has teeth: the challenge is handed to the WebAuthn library **as bytes, not as a
string**. Given a string the library base64url-encodes its UTF-8 bytes, so the challenge the browser sees
would differ from the one we issued — and neither the lookup on the way back nor the comparison against the
client data would match. The fake authenticator echoes the challenge verbatim precisely because that is what
the real module produces; that agreement is load-bearing, not incidental.

## Trust model

**Trusted:** the Worker, D1, KV, and the secrets the deployment holds.

**Not trusted, and treated accordingly:**

- *Clients.* Authority is read from the resolved session, never from a request body. Step-up statements are
  recomputed server-side from the request.
- *Implementing packages.* They receive live credentials, and their tags float: a publish updates the live
  integration. Compatibility is enforced on the way in, by an ingestion check that admits only additive
  changes to an interface — the GraphQL model of schema evolution. They run out of process, on the execution
  cluster described below, and are reached over a request boundary rather than loaded into this Worker. That
  cluster does not exist yet, which is why no operation executes.
- *Connection payloads.* Opaque and encrypted. Nothing above the integrations module handles ciphertext,
  nothing below it handles plaintext, and nothing in the API returns either.

**Residual risks, stated rather than hidden:** losing every passkey loses the account; nothing records what
an operation did, because no operation log is built; the system-type registry is global and only step-up
protects it.

## Build and deploy

`bun run jive:cicd:build` generates `dist`, builds the client and Worker together with Vite and
`@cloudflare/vite-plugin`, and lays out `@jive-sh/app-client` — the contract plus a typed client derived
from it. The app itself is `private: true` and never published; the client package is the only artifact.

Release mechanics are reused from `jive-abstract-library` (`releaseVersion`, `releaseDistTag`, `ensureNpm`,
`publishPackage`) rather than restated, and `effect` is pinned to that package's exact version, because two
copies of Effect break type identity.

**The schema is applied once per isolate**, before the first request, as a layer effect. Every statement is
`if not exists`, so it is cheap and idempotent, and a deployment cannot be running against a database nobody
migrated. This belongs in the deploy step as soon as migrations stop being purely additive — a destructive
change must not run itself on a cold start.

The deploy, in order: validate the manifest, confirm the credentials can configure the configured domains,
create the D1 database and KV namespace if absent, patch the Worker config the Vite plugin emitted with the
real ids and hostnames, `wrangler deploy`, then set `CONNECTION_KEY` as a Worker secret. The account id comes
from the zone the domains live in rather than from a setting, because the account owning the domains is by
definition the one the Worker must live in.

Patching the plugin's emitted config is what keeps one build deployable to several environments: the bundle
is untouched and only the configuration differs. Custom domains are declared as routes with
`custom_domain: true`, so wrangler owns the DNS record and the certificate and nothing is set up by hand.

The domain check runs first on purpose. A deploy lacking zone access does not fail cleanly — it creates the
Worker, then fails attaching the hostname, leaving something live and unreachable under a name still pointing
elsewhere.

`CONNECTION_KEY` is set after the deploy, because a secret cannot be attached to a Worker that does not exist.
On a first deploy that leaves a brief window where the Worker is live and any request touching a stored
credential fails.

Alchemy remains the intended route for declaring resources as code; what is here uses wrangler and the
Cloudflare REST API directly, which is less machinery to carry for the resources this app actually has.

## Where untrusted code will run

Not in this Worker, and not on this platform's request path. The intended answer is a separate execution
cluster that builds an image and runs it, serving two kinds of workload with one mechanism:

- **Third-party implementing packages** run as image-backed services that accept requests. An operation
  becomes a request to the image for that package, with the credential supplied to it rather than held by
  it.
- **Agentic runs** use the same cluster, with outbound access: they can reach the web and call this service
  as an ordinary client, holding a minted session like any other actor.

This is what the `packages` table is waiting for — the image is built from a package at a tag, and
`loaded_version` records which version that build actually resolved. It is also why no operation endpoint
exists: the authority model is finished and the place to execute is not.

Nothing about the cluster is built or designed in detail here. What matters for this service is that
execution is out of process and reached over a request boundary, so the Worker never loads third-party code
into its own isolate.

## Local development

`bun start` generates `dist`, then runs Vite with the Cloudflare plugin: the Worker in real workerd with
real local D1 and KV, the client with hot reload, on `http://localhost:5173`.

Two things are fixed for local use and published in the generated config on purpose. The relying party is
`localhost`, the one domain browsers allow without TLS — a passkey created locally cannot be used against a
deployment, which is intended. And `CONNECTION_KEY` is a known development key: a generated one would make
every restart unable to read the previous run's connections, and it seals nothing that matters. A deployment
sets it as a secret, never as a var.

## Testing

`bun test src` runs against a real SQLite database through the real modules and the real HTTP router.
`src/api/api.test.ts` drives registration, sign-in, step-up, projects, integrations, connections and minted
sessions as a client would.

The tests that matter are the ones a fake authenticator cannot fake: that a challenge is spent once, that a
signature is bound to a single statement and a single account, that an agent token minted by an owner is not
an owner, and that a sealed payload has no representation anywhere in the API. Writing them found two real
defects — an agent session inheriting its issuer's role, and the challenge-encoding mismatch above.

## Dependency notes

**`effect-qb`** is patched. It publishes TypeScript source as its public types, with no `.d.ts` anywhere, so
our compiler options apply to its code as well as ours; `skipLibCheck` does not help, since it only skips
`.d.ts` files. Two consequences, both deliberate:

- `patches/effect-qb@0.23.1.patch` fixes two `SchemaAST.Union(asts, "anyOf")` call sites, whose second
  argument is `{ mode: "anyOf" }` in the Effect version this package uses. Upstream pins an exact
  `effect@4.0.0-rc.112` peer; the runtime is unaffected either way.
- `tsconfig.json` omits `noUnusedLocals`, `noUnusedParameters` and `noPropertyAccessFromIndexSignature`.
  Those three produce 219 errors inside the dependency and none in this package. Vendoring generated
  declarations for the whole dependency would cost more to carry than three stylistic checks are worth.

**`@simplewebauthn/server`** runs on workerd: its dependency tree imports no Node builtins and it uses only
Web Crypto. Verified by running the real registration ceremony against a live local Worker.
