# Jive API

The public REST API behind `jive.sh`. It exists so that a person, an agent, or a CI pipeline can act on the
systems a project is connected to — git hosts, package registries, task boards, messaging servers — without
any of them holding those systems' credentials. Jive holds the credentials; callers hold authority to ask
Jive to use them.

The contract is declared once as an Effect `HttpApi` in `src/api/contract.ts`, which is also what the
published `@jive-sh/app-client` package ships. A typed client, this document, and the server all describe
the same endpoints.

## Concepts

**Account.** Created by registering a passkey. Further passkeys can be added for other devices. There are
no passwords and no email login.

**Project.** The unit that owns integrations and that agents and pipelines run inside. An account belongs
to many; a project's integrations are reachable by all its members, which is the point — a team shares one
connection to a package registry rather than one each. Registration creates an account and its first
project together.

**Role.** `owner` may change a project; `member` may act within it.

**Session.** A bearer token for one actor in one project. Sessions are project-scoped: a token is valid for
the project it was issued for and no other.

| Actor | Obtained by | Authority |
| --- | --- | --- |
| `account` | Signing in with a passkey | The role that account holds in the project |
| `agent` | An owner minting one | Only its grants |
| `pipeline` | An owner minting one | Only its grants |

**Grant.** One operation on one integration, or `*` for every operation that integration offers. A minted
session's grants are its entire authority — an agent token issued by an owner is not an owner.

Grants are scoped to the integration rather than to a connection, because a connection is replaced whenever
its credential is rotated and a grant tied to one would die with it. The gap that leaves is closed by a rule
rather than by the grant: **a connection with an `ownerAccountId` is usable only by that account acting in
person**, so an agent cannot reach a credential a person attached as their own.

**External system type.** A kind of external system, named by the package that declares its interface. The
interface package owns the vocabulary of operations and which of them require a passkey, so adding a
capability to Jive means publishing a package, not changing the schema.

**Package state.** A type and an integration each name a package at a tag, and both report what is known
about the copy in use: `loadedVersion`, the concrete version that tag resolved to when it was last fetched,
and `lastFetchedAt`. Both are `null` until ingestion first fetches it — registered, not yet loaded. The tag
floats, so `loadedVersion` is what actually tells you which code is running.

**Integration.** One configured external system within a project — "our npm", "the personal GitHub" —
implemented by a package satisfying its type's interface. A project may have several of the same type. Its
`name` is a human-facing label; callers never pass it.

**Connection.** A live credential Jive holds on a project's or a person's behalf. Its payload is owned
entirely by the implementing package, sealed with AES-256-GCM, and never returned by the API. What the API
does return is the `label` the package produced when the connection was made.

**An operation names a `connectionId`, not an integration.** An integration can hold several connections —
a personal credential and the project's, or two accounts on the same registry — so naming the integration
would leave the choice of credential to the server. The connection id says exactly which credential to act
with, and it is unguessable.

**Statement.** The canonical, human-readable description of a privileged action — *"Connect npm user @alex
to integration "our-npm" in project alex"*. It is what a passkey signs.

## Authentication

Registration and sign-in are WebAuthn, each two calls: one for options containing a server-issued
challenge, one returning what the authenticator produced. **Neither takes a username.**

```
POST /api/auth/registration/options                       → { options }
POST /api/auth/registration          { challenge, response }
                                                          → { account, project, session }
POST /api/auth/session/options                            → { options }
POST /api/auth/session               { challenge, response, projectId? }
                                                          → { token, session }
```

Registering creates a passkey and nothing else. The handle is **derived from the account id** the server
generates for those options — three words, like `denim-bristle-ocelot` — using the same derivation
`@ozyman42/ozy-cli` applies to credential ids, so names across the two read alike. It comes back on the
created account; a caller never picks one. Both the id and the derived handle are held with the challenge, so
the account created is the one the options were issued for and cannot be switched in between.

Signing in sends no username either: passkeys are registered as discoverable, so the authenticator offers
what it holds and the server learns who is signing in from the assertion.

A person's session lasts twelve hours. Minted sessions set their own lifetime, between a minute and a day.

### Signing in a program on a person's machine

The Jive daemon gets a person's session without it passing through the browser or the Jive extension:

```
POST /api/auth/sign-in-requests                      → { requestId, claimSecret, confirmationCode, loginUrl, expiresAt }
GET  /api/auth/sign-in-requests/:requestId           → { confirmationCode, status: "pending" | "approved", expiresAt }
POST /api/auth/sign-in-requests/:requestId/claim     { claimSecret }
                                                     → { status: "pending" } | { status: "approved", session: { token, session } }
```

1. The daemon opens a request and keeps `claimSecret`, which only it ever holds (the server stores its digest).
2. The daemon shows `confirmationCode` and opens `loginUrl`, `https://jive.sh/login?request=<requestId>`.
3. The login page shows the same code. The person checks it matches, then signs in or creates an account with
   `signInRequestId` in the `/api/auth/session` or `/api/auth/registration` body. That passkey ceremony approves
   the request for the account and project it signs in to.
4. The daemon polls `claim`. Once approved, the first claim with the right secret gets a new twelve-hour person
   session, minted at that moment, and spends the request; any later claim is `404`. Membership is checked again at
   claim time.

A request lasts ten minutes and is approved once. Unknown, expired, used, and wrong-secret all answer the same
`404`. The confirmation code is what keeps a person from approving a request someone else opened and sent them a
link to: the code only matches their own extension's if the request is theirs.

Every reason a token might be unusable — unknown, expired, revoked, or minted by someone who has since left
the project — produces the same 401. A caller cannot tell a revoked token from a mistyped one.

## Authorisation

Three things are checked, in this order, and none of them is read from the request body:

1. **The session resolves** to an actor, a project, and a role.
2. **The project matches.** An endpoint with `:projectId` requires it to be the session's own project.
   A different one is reported as `404`, not `403`: whether a project exists is not something an unrelated
   caller should learn.
3. **Authority suffices.** Changing a project requires `owner` *and* `actorKind: "account"` — a person,
   present. An agent token minted by an owner carries grants, not the owner's authority.

## Step-up

Operations whose damage is not undone by revoking a token require a fresh passkey signature over the
statement describing them: adding or removing a passkey, registering a system type, creating or deleting an
integration, and connecting or disconnecting a credential.

```
POST /api/step-up/options  { statement }  → { options }     # challenge bound to hash(statement)
POST <the real endpoint>   { …, stepUp: { challenge, response } }
```

The statement arrives from the client, and that is safe because it is never trusted. The server stores only
its hash, and the endpoint that consumes the signature **recomputes the statement from the request it
actually received**. A client that displays one thing and does another produces a different hash and is
refused. The statement builders are exported from the contract — and therefore from the client package — so
both sides compute the same text from the same code:

```ts
import { statements } from "@jive-sh/app-client";

const statement = statements.connect({ project: "alex", integration: "our-npm", label: "npm user @alex" });
```

Three further properties hold, each enforced rather than assumed:

- **Single use.** A challenge is removed before it is checked, so a failed attempt burns it too — guessing
  a statement is not free.
- **Bound to the account.** A step-up must be signed by a passkey the calling account itself holds.
- **Bound to one action.** The statement hash is in the challenge, so a signature cannot be moved to a
  different request.

## Where the API answers

A deployment configures two hostnames in `jive.app-cloudflare.domains`, and they may be the same one.

`/api/...` works relative to whichever host served the page, in both modes. That is deliberate: the browser
client needs no configuration and makes no cross-origin request. When the API has a host of its own it is an
additional, public entry point, and requests arriving there get cross-origin headers naming the website
origin — exactly one origin, never reflected.

The published client defaults to the API host baked in at build time, and takes a base URL to reach anything
else.

## Endpoints

| Method | Path | Auth | Step-up | Purpose |
| --- | --- | --- | --- | --- |
| GET | `/api/health` | – | – | Liveness; returns `{ status, version }` |
| POST | `/api/auth/registration/options` | – | – | Begin registering an account |
| POST | `/api/auth/registration` | – | – | Create the account, its first project, and a session |
| POST | `/api/auth/session/options` | – | – | Begin signing in |
| POST | `/api/auth/session` | – | – | Exchange an assertion for a session |
| POST | `/api/auth/sign-in-requests` | – | – | Open a request for a program to be signed in |
| GET | `/api/auth/sign-in-requests/:requestId` | – | – | The request's confirmation code and status |
| POST | `/api/auth/sign-in-requests/:requestId/claim` | claim secret | – | Collect the approved request's session, once |
| POST | `/api/step-up/options` | token | – | Obtain a challenge bound to a statement |
| GET | `/api/account` | token | – | The account and its active passkeys |
| POST | `/api/account/passkeys/options` | token | – | Begin adding a passkey |
| POST | `/api/account/passkeys` | token | yes | Add a passkey |
| POST | `/api/account/passkeys/:credentialId/removal` | token | yes | Revoke a passkey |
| GET | `/api/projects` | token | – | Projects this account belongs to, with roles |
| POST | `/api/projects` | token | – | Create a project, as its owner |
| GET | `/api/projects/:projectId/members` | token | – | Members and roles |
| POST | `/api/projects/:projectId/members` | owner | – | Add a member |
| DELETE | `/api/projects/:projectId/members/:accountId` | owner | – | Remove a member |
| GET | `/api/system-types` | token | – | Registered external system types |
| POST | `/api/system-types` | token | yes | Register a type against an interface package |
| GET | `/api/projects/:projectId/integrations` | token | – | Integrations in the project |
| POST | `/api/projects/:projectId/integrations` | owner | yes | Create an integration |
| POST | `…/integrations/:integrationId/removal` | owner | yes | Delete it, its connections, and its grants |
| GET | `…/integrations/:integrationId/connections` | token | – | Live connections, by label |
| POST | `…/integrations/:integrationId/connections` | owner | yes | Seal and store a credential |
| POST | `…/connections/:connectionId/removal` | owner | yes | Revoke a connection |
| GET | `/api/projects/:projectId/sessions` | token | – | Live sessions and their grants |
| POST | `/api/projects/:projectId/sessions` | owner | yes | Mint an agent or pipeline session |
| DELETE | `/api/projects/:projectId/sessions/:sessionId` | token | – | Revoke a session |

Revoking is deliberately neither owner-only nor step-up: taking authority away must never be harder than
granting it. An owner may revoke anything in the project; anyone else may revoke what they minted,
including their own session.

Removal uses `POST …/removal` rather than `DELETE` wherever step-up applies, because the signature travels
in a request body.

## Not implemented

**Operations.** There is no `POST /api/operations`. Everything above manages *who may act and through
what*; nothing yet performs an action on an external system.

What it waits on is the execution cluster: implementing packages are to be built into images and run there
as services that accept requests, with agentic runs sharing the same mechanism and reaching this API as
ordinary clients. Until that exists there is nowhere to run third-party code that receives credentials, and
running it in the Worker's own isolate would be worse than not running it.

The shape it slots into is settled, though: an operation names a `connectionId` and an operation name, the
vocabulary of operation names belongs to the interface package, grants already carry them, and the two rules
above — connection-not-integration, and personal connections only in person — are what its authorisation
check has to apply. Neither is enforced today, because nothing executes.

**Operation log.** Deferred by decision. See `docs/db-model.md`.

**Device flow for CLIs.** A CLI cannot show a passkey prompt. The intended answer is the standard device
flow — ask for a code, approve it in a browser, exchange the code for a token — but today a CLI needs a
minted session instead.

**Pipeline identity.** A pipeline actor is named and granted like any other, but it authenticates with a
minted bearer token rather than proving a CI provider's workload identity. Verifying a GitHub Actions OIDC
token and mapping it to a project is the intended replacement.

**Account recovery.** See `docs/db-model.md`.

## Known gaps

**Anyone can register a system type.** It is step-up, so it takes a present person, but it is not otherwise
restricted — and the registry is global. It needs either an administrative role or per-project types.

**Projects are not reachable across sessions.** A session is scoped to one project, so acting in a second
project means signing in again for it. That is deliberate but unergonomic; a project-switch endpoint that
re-issues a session for another of the account's projects would fix it without weakening the scoping.
