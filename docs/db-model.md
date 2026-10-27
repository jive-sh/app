# Database model

The schema as implemented, in `src/modules/database/schema.ts`. That file is the source of truth for both
queries and migrations; this document explains the shape and the decisions behind it.

The store is **Cloudflare D1** (SQLite). Short-lived state — WebAuthn challenges — is not here at all; it
lives in **Workers KV**, because nothing in it is worth keeping once its ceremony is over.

## Conventions

**A multi-row change goes through `Database.batch`.** D1 has no interactive transactions, only `batch`,
which it runs inside an implicit transaction — so a change that must not half-apply has to be expressed as a
statement list up front rather than wrapped in begin/commit. Registration is one such batch: account,
passkey, project, membership, session. Every partial outcome there is unusable, since an account with no
passkey can never be signed into and its username is already taken.

**Timestamps are ISO-8601 UTC text.** SQLite has no date type, and lexicographic order over that format is
chronological order, so `expires_at > now` is a plain string comparison an index can serve.

**Identifiers are `text`, not a uuid type.** effect-qb's `uuid` datatype refuses comparison with a plain
string, so every lookup would need a cast. The format is already enforced at the API boundary.

**Revocation sets a column; it does not delete a row.** What was once granted stays auditable.

**No column is called `name` on a table that needs a composite key.** `Table.Class` exposes columns as class
statics, and a class already has a `name` — `SomeTable.name` would read `"SomeTable"` rather than the column.
Hence `package_name` and `package_tag`.

**Natural keys where they exist.** `project_members` is keyed by `(project_id, account_id)` and
`session_grants` by `(session_id, integration_id, operation)`: nothing else identifies those rows, so a
surrogate id would only be a second way to name one. Getting this required a detour — effect-qb can declare a
composite key only through `Table.Class`, and `innerJoin` rejects that form, so each table is declared as a
class and `Table.alias(Class, "<its own name>")` is what queries use. The rendered SQL is identical.

## Tables

```
accounts
- account_id: text PK
- username: text UNIQUE
- created_at: text

passkeys
- credential_id: text PK
- account_id: text FK -> accounts
- public_key: text                      # COSE, base64url
- created_at: text
- revoked_at: text NULL
  INDEX (account_id)

projects
- project_id: text PK
- nickname: text UNIQUE
- created_at: text

project_members
- project_id: text  ┐ composite PK, FK -> projects
- account_id: text  ┘ composite PK, FK -> accounts
- role: text                            # 'owner' | 'member'
- created_at: text
  INDEX (account_id)

packages
- package_name: text  ┐ composite PK
- package_tag: text   ┘ the tag floats; a publish to it is what a later fetch loads
- loaded_version: text NULL             # concrete version the tag resolved to when last fetched
- last_fetched_at: text NULL            # null, with loaded_version, means never ingested
- created_at: text

external_system_types
- type_name: text PK                    # e.g. 'package-registry'
- interface_package_name: text  ┐ composite FK -> packages
- interface_package_tag: text   ┘

external_system_integrations
- integration_id: text PK
- project_id: text FK -> projects
- name: text                            # unique in the project; a label, not what operations name
- type_name: text FK -> external_system_types
- implementing_package_name: text  ┐ composite FK -> packages
- implementing_package_tag: text   ┘
- created_at: text
  UNIQUE (project_id, name)
  INDEX (project_id)

external_system_integration_connections
- connection_id: text PK
- external_system_integration_id: text FK -> external_system_integrations
- metadata: json                        # { label, details } — package-owned, for display only
- sealed_payload: text                  # AES-256-GCM, '<nonce>.<ciphertext>', base64url
- key_version: integer                  # which key sealed it
- owner_account_id: text NULL           # null means the project owns this connection
- created_by_account_id: text FK -> accounts
- session_expires_at: text NULL
- session_is_renewable: integer
- created_at: text
- revoked_at: text NULL
  INDEX (external_system_integration_id)

sessions
- session_id: text PK                   # an identifier, never a credential
- token_hash: text UNIQUE               # SHA-256 of the bearer token, hex
- project_id: text FK -> projects
- actor_kind: text                      # 'account' | 'agent' | 'pipeline'
- actor_id: text
- issued_by_account_id: text FK -> accounts
- created_at: text
- expires_at: text
- revoked_at: text NULL
  INDEX (project_id), INDEX (issued_by_account_id)

session_grants
- session_id: text                      ┐ composite PK, FK -> sessions
- external_system_integration_id: text  │ composite PK, FK -> external_system_integrations
- operation: text                       ┘ composite PK; an operation name, or '*'
  INDEX (external_system_integration_id)

sign_in_requests
- request_id: text PK                   # an identifier: it travels in the login page's URL
- claim_secret_hash: text               # SHA-256 of the secret only the requesting program holds
- approved_account_id: text NULL
- approved_project_id: text NULL
- approved_at: text NULL
- claimed_at: text NULL
- claim_nonce: text NULL                # set with claimed_at; the claim whose nonce is stored won
- created_at: text
- expires_at: text
```

## Why each of these looks the way it does

**`sign_in_requests` is in D1, not KV, although it lives ten minutes.** Approving and claiming one grants a
session, and KV's eventually consistent reads could let a stale replica answer a second claim. Approval and claim
are each one conditional `update` (`... where claimed_at is null`), read back to see which attempt won, since D1
serialises writes. Expired requests are deleted when a new one is opened: anyone may open one, and they grant
nothing once expired.

**`sessions.token_hash`, not `session_id`, is the credential.** A guid is not a secret: it appears in logs,
in listings and in URLs. The token is 32 random bytes prefixed `jive_`, returned once at mint time, and
only its digest is stored. There is no way to read a token back out.

**`actor_kind` and `actor_id` are separate columns.** A tuple packed into one string cannot be indexed or
joined, and the kind is exactly what authorisation branches on.

**`issued_by_account_id` records provenance.** It answers "who gave this agent authority", which the actor
alone does not. It also does real work: resolving a session joins through that account's membership of the
session's project, so removing someone from a project immediately stops every token they minted inside it
from resolving. There is no sweep to run and nothing to forget.

**`session_grants` is a table, not a field.** When a connection is compromised you want to find every
session that could reach it. As a table that is one index lookup; as a packed permission string it is a
scan that parses every row.

**Grants name an integration, not a connection, although operations name a connection.** A connection is
replaced whenever its credential is rotated, and a grant tied to one would die with it. What stops an agent
reaching a person's own credential is a rule instead: a connection with an `owner_account_id` is usable only
by that account acting in person. That rule is documented and not yet enforced, because nothing executes
operations.

**`metadata` sits beside `sealed_payload`, not inside it.** The payload holds live credentials and is
encrypted, so nothing inside it is readable for a list view — rendering a settings page would mean
decrypting every row. The label is produced by the implementing package during the connect flow, when it
still has the upstream profile in hand, and refreshed on renewal. Listing connections therefore decrypts
nothing and runs no package code, and a connection stays visible and revocable even if its implementing
package is broken or gone.

**`key_version` exists so the sealing key can rotate** without rewriting every row in one transaction.

**Ingestion and execution are not built.** No code fetches a package, watches a tag, or runs anything: the
intended shape is an execution cluster that builds an image per package and serves requests to it. `packages`
is where that process will record what it loaded.

**A package at a tag is its own row.** `packages` exists so that the copy of a package currently in use has
somewhere to be described: `loaded_version` is the concrete version its tag resolved to at the last fetch,
which is how a tag that has moved becomes visible, and `last_fetched_at` says when. Both are null until the
first fetch — registered, not yet ingested — which is a state worth being able to see. Two types or
integrations naming the same package at the same tag share one row rather than each carrying a copy of the
pair, and the row is created on demand when the first of them is registered. Whether ingestion accepted a
fetch, and what it checked, belongs here too; that check is not designed, so nothing records it.

**Package tags float.** A publish to an implementation's tag updates the live integration. What keeps that
safe is a compatibility check at ingestion, which lets an interface evolve the way a GraphQL schema does —
additively — and refuses a change that would break the implementations already running against it. Freezing
a version per integration instead would leave every one of them needing a manual bump.

**`accounts.username` is derived, not chosen.** It comes from the account id, so there is no sign-up form and
nothing to reconcile. Registration draws a fresh id if the derived name is taken.

**Passkeys carry no label.** A readable name is derived from the credential id, which is a pure function of
data already here; storing the result would be a second copy that can disagree with the first.

**There is no signature counter on `passkeys`.** The WebAuthn counter is clone detection, and synced
passkeys — the common case — report zero. A stored counter would detect nothing while rejecting legitimate
assertions, so it is deliberately not attempted rather than attempted badly.

**Two roles only.** `owner` may change the project; `member` may act within it. Enough to stop an ordinary
member removing the owner or attaching a credential, without inventing a permission system ahead of a need.

## What is deliberately absent

**No operation log.** Operations are recorded nowhere yet. An OLTP table is the wrong home for an
append-only event stream, and the right one — Cloudflare Pipelines into R2, or Analytics Engine — is not
built. Until it is, an operation leaves no trace beyond its effects.

**No pending-operation table.** Step-up needs no stored intent: the challenge carries the hash of the
statement being authorised, which binds a signature to one action without a row to clean up.

**No account recovery.** Passkeys are the whole of an account's identity, and there is no password or email
to fall back on. The only protection today is that the last usable passkey cannot be removed. Losing every
device still means losing the account; recovery codes or a required second passkey are not implemented.
