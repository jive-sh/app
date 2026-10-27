import { pipe, Schema } from "effect";
import { Column, ForeignKey, Index, PrimaryKey, Query, Table, Unique } from "effect-qb";

/**
 * The relational schema, in one file, as the single source of truth for both queries and migrations.
 *
 * Three conventions hold throughout.
 *
 * Timestamps are ISO-8601 UTC text rather than a native datetime, because SQLite has no date type and
 * lexicographic order over that format is chronological order — so `expires_at > now` is a plain string
 * comparison an index can serve.
 *
 * Identifiers are `text`, not effect-qb's `uuid` datatype. A uuid-typed column refuses comparison with a
 * plain string, so every lookup would need a cast; the format is already enforced at the API boundary,
 * where a malformed id should be rejected anyway.
 *
 * Nothing is deleted to express revocation: a `revoked_at` is set, so that what was once granted can still
 * be audited afterwards.
 *
 * Each table is declared twice over, for one reason. `Table.Class` is the only form that can declare a
 * composite primary key or a multi-column unique constraint, but `innerJoin` does not accept it — while
 * aliasing a class back to its own name yields a definition that joins and renders identically. So the class
 * is the declaration and the alias is what queries use. That pair is what lets `project_members` and
 * `session_grants` be keyed by the columns that actually identify them, rather than by a surrogate id whose
 * only purpose would be to work around the library.
 *
 * One trap that follows from the class form: a column called `name` would be shadowed on the class by
 * `Function.name`, so `SomeTable.name` reads "SomeTable" rather than the column. Columns here are therefore
 * named `package_name` and the like, never bare `name`, except on tables whose columns are only ever reached
 * through the alias.
 */

/** An ISO-8601 UTC instant, e.g. `2026-09-30T18:04:11.000Z`. */
const instant = () => Column.text();

class AccountsDefinition extends Table.Class<AccountsDefinition>("accounts")({
  account_id: pipe(Column.text(), Column.primaryKey),
  /** The account's handle, and the only human-chosen identifier it has. */
  username: pipe(Column.text(), Column.unique),
  created_at: instant(),
}) {}

/**
 * A passkey.
 *
 * There is no label. A readable name for a credential is derived from its id, which is a pure function of
 * data already here — storing the result would be a second copy that can disagree with the first.
 *
 * There is also no signature counter. Synced passkeys — the common case — report zero, so a stored counter
 * would detect nothing while rejecting legitimate assertions; clone detection is deliberately not
 * attempted rather than attempted badly.
 */
class PasskeysDefinition extends Table.Class<PasskeysDefinition>("passkeys")({
  credential_id: pipe(Column.text(), Column.primaryKey),
  account_id: pipe(Column.text(), Column.references(() => Accounts.account_id)),
  /** The COSE public key, base64url encoded. */
  public_key: Column.text(),
  created_at: instant(),
  revoked_at: pipe(instant(), Column.nullable),
}) {
  static readonly [Table.options] = [Index.make((table) => [table.account_id])];
}

/**
 * A project: the unit that owns integrations and that agents and pipelines run inside. An account can
 * belong to many, and a project's integrations are reachable by all of its members — which is the point,
 * since a team shares one connection to a package registry rather than one each.
 */
class ProjectsDefinition extends Table.Class<ProjectsDefinition>("projects")({
  project_id: pipe(Column.text(), Column.primaryKey),
  nickname: pipe(Column.text(), Column.unique),
  created_at: instant(),
}) {}

/**
 * Membership, with the role that decides whether a member may change the project rather than merely act
 * within it. Two roles only: enough to stop an ordinary member removing the owner or attaching a new
 * credential, without inventing a permission system ahead of a need for one.
 *
 * The project and account together are the key. There is nothing else that identifies a membership, so a
 * surrogate id would only be a second way to name the same row.
 */
class ProjectMembersDefinition extends Table.Class<ProjectMembersDefinition>("project_members")({
  project_id: pipe(Column.text(), Column.references(() => Projects.project_id)),
  account_id: pipe(Column.text(), Column.references(() => Accounts.account_id)),
  /** `owner` or `member`; the vocabulary is `ProjectRole` in the API contract. */
  role: Column.text(),
  created_at: instant(),
}) {
  static readonly [Table.options] = [
    PrimaryKey.make((table) => [table.project_id, table.account_id]),
    Index.make((table) => [table.account_id]),
  ];
}

/**
 * A package at a tag, and what is known about the copy of it currently in use.
 *
 * Its own table because a package is a thing with a history rather than two strings on whatever references
 * it: the same package can back several types or integrations, and the ingestion that fetches it has state
 * worth recording once. `loaded_version` is the concrete version the tag resolved to when it was last
 * fetched, which is how a tag that has moved becomes visible; both it and `last_fetched_at` are null until
 * the first fetch, which is a real state — registered but not yet ingested.
 *
 * Whether ingestion accepted a fetch, and what it checked, will belong here too; that check is not designed
 * yet, so nothing records it.
 */
class PackagesDefinition extends Table.Class<PackagesDefinition>("packages")({
  package_name: Column.text(),
  /** The tag, which floats: a publish to it is what makes a later fetch load something new. */
  package_tag: Column.text(),
  /** The concrete version `package_tag` pointed at when it was last fetched. */
  loaded_version: pipe(Column.text(), Column.nullable),
  last_fetched_at: pipe(instant(), Column.nullable),
  created_at: instant(),
}) {
  static readonly [Table.options] = [
    PrimaryKey.make((table) => [table.package_name, table.package_tag]),
  ];
}

/**
 * A kind of external system — a code repository host, a package registry, a message server — named by the
 * package that declares its interface. The interface package owns the vocabulary of operations and which of
 * them require a passkey, so adding a capability to Jive means publishing a package, not changing this
 * schema.
 */
class ExternalSystemTypesDefinition extends Table.Class<ExternalSystemTypesDefinition>("external_system_types")({
  type_name: pipe(Column.text(), Column.primaryKey),
  interface_package_name: Column.text(),
  interface_package_tag: Column.text(),
}) {
  static readonly [Table.options] = [
    ForeignKey.make(
      (table) => [table.interface_package_name, table.interface_package_tag],
      () => [PackagesDefinition.package_name, PackagesDefinition.package_tag],
    ),
  ];
}

/**
 * One configured external system within a project — "our npm", "the personal GitHub" — implemented by a
 * package satisfying the type's interface. A project may have several of the same type, and each may hold
 * several connections, which is why an operation names the connection it acts with rather than this row.
 */
class ExternalSystemIntegrationsDefinition extends Table.Class<ExternalSystemIntegrationsDefinition>("external_system_integrations")({
  integration_id: pipe(Column.text(), Column.primaryKey),
  project_id: pipe(Column.text(), Column.references(() => Projects.project_id)),
  /** Unique within its project. A human-facing label, not an identifier callers pass to an operation. */
  name: Column.text(),
  type_name: pipe(Column.text(), Column.references(() => ExternalSystemTypes.type_name)),
  implementing_package_name: Column.text(),
  implementing_package_tag: Column.text(),
  created_at: instant(),
}) {
  static readonly [Table.options] = [
    Unique.make((table) => [table.project_id, table.name]),
    Index.make((table) => [table.project_id]),
    ForeignKey.make(
      (table) => [table.implementing_package_name, table.implementing_package_tag],
      () => [PackagesDefinition.package_name, PackagesDefinition.package_tag],
    ),
  ];
}

/** What a connection's implementing package publishes about it: for display, never for logic. */
export const ConnectionMetadata = Schema.Struct({
  /**
   * Human-readable description of what is connected — "GitHub user @alex (repo, read:org)". Produced by the
   * implementing package during the connect flow, while it still has the upstream profile in hand, and
   * refreshed on renewal.
   */
  label: Schema.NonEmptyString,
  /** Anything else the package wants shown. Never interpreted here. */
  details: Schema.Record(Schema.String, Schema.String),
});
export type ConnectionMetadata = Schema.Schema.Type<typeof ConnectionMetadata>;

/**
 * A live connection to an external account: the credential Jive holds on a caller's behalf.
 *
 * `sealed_payload` is opaque and encrypted, its plaintext shape owned entirely by the implementing package.
 * Everything the application needs in order to show or decide anything is a column beside it, so listing
 * connections never decrypts a credential and never runs package code.
 */
class ExternalSystemIntegrationConnectionsDefinition extends Table.Class<ExternalSystemIntegrationConnectionsDefinition>("external_system_integration_connections")({
  connection_id: pipe(Column.text(), Column.primaryKey),
  external_system_integration_id: pipe(Column.text(), Column.references(() => ExternalSystemIntegrations.integration_id)),
  metadata: Column.json(ConnectionMetadata),
  /** AES-256-GCM over the package-owned payload, as `<base64url nonce>.<base64url ciphertext>`. */
  sealed_payload: Column.text(),
  /** Which key sealed it, so a key can be rotated without rewriting every row at once. */
  key_version: Column.int(),
  /** Set when one person's own credential backs this connection; null when the project owns it. */
  owner_account_id: pipe(Column.text(), Column.nullable),
  created_by_account_id: pipe(Column.text(), Column.references(() => Accounts.account_id)),
  /** When the upstream credential stops working, if it expires at all. */
  session_expires_at: pipe(instant(), Column.nullable),
  session_is_renewable: Column.boolean(),
  created_at: instant(),
  revoked_at: pipe(instant(), Column.nullable),
}) {
  static readonly [Table.options] = [Index.make((table) => [table.external_system_integration_id])];
}

/**
 * A bearer session, for a person, an agent, or a pipeline.
 *
 * `token_hash` is what is stored; the token itself is returned once and never again. `session_id` is an
 * identifier, not a credential — it appears in logs and in listings, so it must not be the thing that
 * grants access.
 */
class SessionsDefinition extends Table.Class<SessionsDefinition>("sessions")({
  session_id: pipe(Column.text(), Column.primaryKey),
  /** SHA-256 of the bearer token, hex encoded: how a request is resolved to a session. */
  token_hash: pipe(Column.text(), Column.unique),
  project_id: pipe(Column.text(), Column.references(() => Projects.project_id)),
  /** `account`, `agent`, or `pipeline`. Split from the id so it can be queried and indexed. */
  actor_kind: Column.text(),
  actor_id: Column.text(),
  /** The person who minted this session; for their own sign-in, themselves. */
  issued_by_account_id: pipe(Column.text(), Column.references(() => Accounts.account_id)),
  created_at: instant(),
  expires_at: instant(),
  revoked_at: pipe(instant(), Column.nullable),
}) {
  static readonly [Table.options] = [
    Index.make((table) => [table.project_id]),
    Index.make((table) => [table.issued_by_account_id]),
  ];
}

/**
 * What a session is allowed to do: one row per integration-and-operation pair, and the three together are
 * the key.
 *
 * A table rather than a field so revocation can run the other way. When a connection is compromised, every
 * session holding a grant against its integration is one index lookup away, instead of a scan that parses a
 * permission string on every row.
 */
class SessionGrantsDefinition extends Table.Class<SessionGrantsDefinition>("session_grants")({
  session_id: pipe(Column.text(), Column.references(() => Sessions.session_id)),
  external_system_integration_id: pipe(Column.text(), Column.references(() => ExternalSystemIntegrations.integration_id)),
  /** An operation named by the integration's interface, or `*` for every operation it offers. */
  operation: Column.text(),
}) {
  static readonly [Table.options] = [
    PrimaryKey.make((table) => [table.session_id, table.external_system_integration_id, table.operation]),
    Index.make((table) => [table.external_system_integration_id]),
  ];
}

/**
 * A request from a program on someone's machine — the Jive daemon — to be signed in by a person in a browser.
 *
 * The daemon opens one and keeps `claim_secret_hash`'s secret; the person opens the login page with the request
 * id, signs in with a passkey, and that sign-in records which account and project approved it. The daemon then
 * claims it with the secret and receives a session minted at that moment, so the session's token passes through
 * no browser and is never stored. A claim sets `claimed_at` and `claim_nonce` in one conditional update, so of
 * two claims exactly one wins.
 *
 * In D1 rather than KV because it grants authority, and KV's eventual consistency could let a stale replica
 * answer a second claim.
 */
class SignInRequestsDefinition extends Table.Class<SignInRequestsDefinition>("sign_in_requests")({
  /** An identifier, not a credential: it travels in the login page's URL. */
  request_id: pipe(Column.text(), Column.primaryKey),
  /** SHA-256 of the secret only the program that opened the request holds. */
  claim_secret_hash: Column.text(),
  approved_account_id: pipe(Column.text(), Column.nullable),
  approved_project_id: pipe(Column.text(), Column.nullable),
  approved_at: pipe(instant(), Column.nullable),
  claimed_at: pipe(instant(), Column.nullable),
  /** Random per claim attempt; the attempt whose nonce is stored is the one that won. */
  claim_nonce: pipe(Column.text(), Column.nullable),
  created_at: instant(),
  expires_at: instant(),
}) {}

/**
 * What every query uses. Aliasing each class to its own name changes nothing in the rendered SQL — the
 * table is still `"accounts"`, not `"accounts" as "a"` — and yields the table form `innerJoin` accepts.
 */
export const Packages = Table.alias(PackagesDefinition, "packages");
export const Accounts = Table.alias(AccountsDefinition, "accounts");
export const Passkeys = Table.alias(PasskeysDefinition, "passkeys");
export const Projects = Table.alias(ProjectsDefinition, "projects");
export const ProjectMembers = Table.alias(ProjectMembersDefinition, "project_members");
export const ExternalSystemTypes = Table.alias(ExternalSystemTypesDefinition, "external_system_types");
export const ExternalSystemIntegrations = Table.alias(ExternalSystemIntegrationsDefinition, "external_system_integrations");
export const ExternalSystemIntegrationConnections = Table.alias(ExternalSystemIntegrationConnectionsDefinition, "external_system_integration_connections");
export const Sessions = Table.alias(SessionsDefinition, "sessions");
export const SessionGrants = Table.alias(SessionGrantsDefinition, "session_grants");
export const SignInRequests = Table.alias(SignInRequestsDefinition, "sign_in_requests");

/**
 * Every statement that brings an empty database up to this schema, in the order foreign keys require. Each
 * is `if not exists`, so applying it to an up-to-date database is a no-op — which is what lets local
 * development migrate on every start.
 *
 * The casts are effect-qb's one gap: its `createTable` and `createIndex` signatures do not accept the table
 * form that can declare keys and constraints, although they render it correctly. Confining the casts to this
 * list is what keeps them out of every query.
 */

export const MIGRATION = [
  Query.createTable(AccountsDefinition as never, { ifNotExists: true }),
  Query.createTable(PasskeysDefinition as never, { ifNotExists: true }),
  Query.createTable(ProjectsDefinition as never, { ifNotExists: true }),
  Query.createTable(ProjectMembersDefinition as never, { ifNotExists: true }),
  Query.createTable(PackagesDefinition as never, { ifNotExists: true }),
  Query.createTable(ExternalSystemTypesDefinition as never, { ifNotExists: true }),
  Query.createTable(ExternalSystemIntegrationsDefinition as never, { ifNotExists: true }),
  Query.createTable(ExternalSystemIntegrationConnectionsDefinition as never, { ifNotExists: true }),
  Query.createTable(SessionsDefinition as never, { ifNotExists: true }),
  Query.createTable(SessionGrantsDefinition as never, { ifNotExists: true }),
  Query.createTable(SignInRequestsDefinition as never, { ifNotExists: true }),

  // SQLite cannot declare an index inside `create table`, so the indexes declared on the tables above are
  // created here. Keys and unique constraints are not repeated: those the table form does carry.
  Query.createIndex(PasskeysDefinition as never, ["account_id"], { ifNotExists: true }),
  Query.createIndex(ProjectMembersDefinition as never, ["account_id"], { ifNotExists: true }),
  Query.createIndex(ExternalSystemIntegrationsDefinition as never, ["project_id"], { ifNotExists: true }),
  Query.createIndex(ExternalSystemIntegrationConnectionsDefinition as never, ["external_system_integration_id"], { ifNotExists: true }),
  Query.createIndex(SessionsDefinition as never, ["project_id"], { ifNotExists: true }),
  Query.createIndex(SessionsDefinition as never, ["issued_by_account_id"], { ifNotExists: true }),
  Query.createIndex(SessionGrantsDefinition as never, ["external_system_integration_id"], { ifNotExists: true }),
];
