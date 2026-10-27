import { Context, Schema } from "effect";
import { HttpApi, HttpApiEndpoint, HttpApiGroup, HttpApiMiddleware, HttpApiSchema, HttpApiSecurity } from "effect/unstable/httpapi";

/**
 * The service's HTTP contract, free of any handler code: this file is what ships in the generated
 * client package, so a consumer gets the endpoints, their schemas, and the statement vocabulary
 * without the implementation.
 *
 * Everything a caller and the server must agree on lives here — including `statements`, because the
 * text a person approves with their passkey has to be byte-identical on both sides or the signature
 * will not match.
 */

// ---------------------------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------------------------

export class Unauthorized extends Schema.Error<Unauthorized>("jive/Unauthorized")({
  _tag: Schema.tag("Unauthorized"),
  message: Schema.String,
}, { description: "No valid session was presented", httpApiStatus: 401 }) {}

/** The session is valid but does not carry the authority this call needs, step-up included. */
export class Forbidden extends Schema.Error<Forbidden>("jive/Forbidden")({
  _tag: Schema.tag("Forbidden"),
  message: Schema.String,
}, { description: "The caller may not perform this operation", httpApiStatus: 403 }) {}

export class NotFound extends Schema.Error<NotFound>("jive/NotFound")({
  _tag: Schema.tag("NotFound"),
  message: Schema.String,
}, { description: "No such resource", httpApiStatus: 404 }) {}

/** A name that must be unique is taken, or the resource is not in a state that allows this. */
export class Conflict extends Schema.Error<Conflict>("jive/Conflict")({
  _tag: Schema.tag("Conflict"),
  message: Schema.String,
}, { description: "The request conflicts with the current state", httpApiStatus: 409 }) {}

export class BadRequest extends Schema.Error<BadRequest>("jive/BadRequest")({
  _tag: Schema.tag("BadRequest"),
  message: Schema.String,
}, { description: "The request was understood but cannot be accepted", httpApiStatus: 400 }) {}

/** A WebAuthn ceremony that did not verify. Separate from `Unauthorized` so clients can retry it. */
export class CeremonyRejected extends Schema.Error<CeremonyRejected>("jive/CeremonyRejected")({
  _tag: Schema.tag("CeremonyRejected"),
  message: Schema.String,
}, { description: "The passkey ceremony did not verify", httpApiStatus: 401 }) {}

// ---------------------------------------------------------------------------------------------
// Vocabulary
// ---------------------------------------------------------------------------------------------

/**
 * Who is acting. This is a property of the session rather than of a request: a token minted for an
 * agent is an agent session for its whole life, and cannot present itself as its issuer.
 */
export const ActorKind = Schema.Literals(["account", "agent", "pipeline"]);
export type ActorKind = Schema.Schema.Type<typeof ActorKind>;

/**
 * `owner` may change the project — members, integrations, connections, sessions. `member` may act
 * within it. Deliberately only two: enough to stop a member removing the owner or attaching a new
 * credential, without inventing a permission system ahead of a need for one.
 */
export const ProjectRole = Schema.Literals(["owner", "member"]);
export type ProjectRole = Schema.Schema.Type<typeof ProjectRole>;

/** An instant, ISO-8601 UTC. */
const Instant = Schema.String;

/** A v4 identifier. `Schema.String` with the UUID check, which is also what the JSON schema reports. */
const Uuid = Schema.String.check(Schema.isUUID());

/**
 * A grant: one operation on one integration. `*` means every operation that integration's interface
 * offers, which is the right default for a release pipeline and the wrong one for an agent.
 */
export const Grant = Schema.Struct({
  integrationId: Uuid,
  operation: Schema.NonEmptyString,
});
export type Grant = Schema.Schema.Type<typeof Grant>;

/**
 * A passkey assertion authorising one specific operation, presented alongside the request it
 * authorises. `challenge` is the value returned by `POST /api/step-up/options`; `response` is what
 * the authenticator produced for it.
 */
export const StepUp = Schema.Struct({
  challenge: Schema.NonEmptyString,
  response: Schema.Unknown,
});
export type StepUp = Schema.Schema.Type<typeof StepUp>;

// ---------------------------------------------------------------------------------------------
// Statements
// ---------------------------------------------------------------------------------------------

/**
 * The canonical text of each step-up operation. A statement is what a person reads and what their
 * passkey signs, so a signature authorises exactly one action: approving "disconnect the npm
 * integration" cannot be replayed as "publish to the production tag".
 *
 * These builders are the single source of truth for that text. The server recomputes the statement
 * from the request it actually received and requires the hash to match the one the challenge was
 * issued for — so a client that displays something other than what it is about to do is rejected,
 * rather than trusted.
 */
export const statements = {
  addPasskey: (input: { readonly username: string }): string =>
    `Add a passkey to account ${input.username}`,
  removePasskey: (input: { readonly username: string; readonly credentialId: string }): string =>
    `Remove passkey ${input.credentialId} from account ${input.username}`,
  registerSystemType: (input: { readonly typeName: string; readonly interfacePackage: string }): string =>
    `Register external system type "${input.typeName}" implemented against ${input.interfacePackage}`,
  createIntegration: (input: { readonly project: string; readonly name: string; readonly implementingPackage: string }): string =>
    `Create integration "${input.name}" in project ${input.project}, implemented by ${input.implementingPackage}`,
  deleteIntegration: (input: { readonly project: string; readonly name: string }): string =>
    `Delete integration "${input.name}" from project ${input.project}`,
  connect: (input: { readonly project: string; readonly integration: string; readonly label: string }): string =>
    `Connect ${input.label} to integration "${input.integration}" in project ${input.project}`,
  disconnect: (input: { readonly project: string; readonly integration: string; readonly connectionId: string }): string =>
    `Disconnect ${input.connectionId} from integration "${input.integration}" in project ${input.project}`,
  mintSession: (input: { readonly project: string; readonly actor: string; readonly grants: number }): string =>
    `Mint a session for ${input.actor} in project ${input.project} with ${input.grants} grant(s)`,
} as const;

// ---------------------------------------------------------------------------------------------
// Resources
// ---------------------------------------------------------------------------------------------

export const Health = Schema.Struct({
  status: Schema.Literal("ok"),
  version: Schema.NonEmptyString,
});

export const Account = Schema.Struct({
  accountId: Uuid,
  username: Schema.NonEmptyString,
  createdAt: Instant,
});

/**
 * A passkey. There is no stored name: a readable one is derived from the credential id, so the server would
 * only be returning a second copy of something the client already has.
 */
export const Passkey = Schema.Struct({
  credentialId: Schema.NonEmptyString,
  createdAt: Instant,
});

/** A session as it can safely be listed: everything except the token, which is returned once. */
export const Session = Schema.Struct({
  sessionId: Uuid,
  projectId: Uuid,
  actorKind: ActorKind,
  actorId: Schema.NonEmptyString,
  issuedByAccountId: Uuid,
  createdAt: Instant,
  expiresAt: Instant,
  grants: Schema.Array(Grant),
});

/** The one response that contains a bearer token. It is not retrievable afterwards. */
export const IssuedSession = Schema.Struct({
  token: Schema.NonEmptyString,
  session: Session,
});

export const Project = Schema.Struct({
  projectId: Uuid,
  nickname: Schema.NonEmptyString,
  createdAt: Instant,
});

export const Membership = Schema.Struct({
  project: Project,
  role: ProjectRole,
});

export const Member = Schema.Struct({
  accountId: Uuid,
  username: Schema.NonEmptyString,
  role: ProjectRole,
});

/**
 * What a package at a tag is currently known to be. Both are null until ingestion first fetches it, which is
 * a real state — registered, not yet loaded — rather than missing data.
 */
const PackageState = {
  /** The concrete version the tag resolved to when it was last fetched. */
  loadedVersion: Schema.NullOr(Schema.NonEmptyString),
  lastFetchedAt: Schema.NullOr(Instant),
} as const;

export const SystemType = Schema.Struct({
  typeName: Schema.NonEmptyString,
  interfacePackageName: Schema.NonEmptyString,
  interfacePackageTag: Schema.NonEmptyString,
  ...PackageState,
});

export const Integration = Schema.Struct({
  integrationId: Uuid,
  projectId: Uuid,
  name: Schema.NonEmptyString,
  typeName: Schema.NonEmptyString,
  implementingPackageName: Schema.NonEmptyString,
  implementingPackageTag: Schema.NonEmptyString,
  createdAt: Instant,
  ...PackageState,
});

/**
 * What the implementing package publishes about a connection. `label` is what a person sees in a
 * listing, which is why it is a column beside the sealed payload rather than a field inside it: showing
 * connections must not require decrypting credentials or running package code.
 */
export const ConnectionMetadata = Schema.Struct({
  label: Schema.NonEmptyString,
  details: Schema.Record(Schema.String, Schema.String),
});

export const Connection = Schema.Struct({
  connectionId: Uuid,
  integrationId: Uuid,
  metadata: ConnectionMetadata,
  /** Set when one person's own credential backs it; absent when the project owns it. */
  ownerAccountId: Schema.NullOr(Uuid),
  sessionExpiresAt: Schema.NullOr(Instant),
  sessionIsRenewable: Schema.Boolean,
  createdAt: Instant,
});

/** The result of a WebAuthn ceremony request: opaque here, passed straight to the browser API. */
const CeremonyOptions = Schema.Struct({ options: Schema.Unknown });

// ---------------------------------------------------------------------------------------------
// Authentication
// ---------------------------------------------------------------------------------------------

/**
 * Resolved from the presented token. A handler reads authority from this and never from the request
 * body, so a caller cannot name a project it is not scoped to.
 */
export interface CallerShape {
  readonly sessionId: string;
  readonly projectId: string;
  readonly actorKind: ActorKind;
  readonly actorId: string;
  /** The account this session acts for: itself for a person, its issuer for an agent or pipeline. */
  readonly accountId: string;
  readonly username: string;
  readonly role: ProjectRole;
}

export class Caller extends Context.Service<Caller, CallerShape>()("jive/Caller") {}

/**
 * The bearer scheme every authenticated endpoint sits behind. Declared here because generated clients
 * need the middleware's identity to know which endpoints require a token.
 */
export class Authenticated extends HttpApiMiddleware.Service<Authenticated, {
  provides: Caller;
}>()("jive/Authenticated", {
  security: { bearer: HttpApiSecurity.bearer },
  error: Unauthorized,
}) {}

// ---------------------------------------------------------------------------------------------
// Groups
// ---------------------------------------------------------------------------------------------

const health = HttpApiGroup.make("health")
  .add(HttpApiEndpoint.get("get", "/health", { success: Health }));

/**
 * Registration and sign-in. Both are two calls: one to obtain options containing a server-issued challenge,
 * one to return what the authenticator produced. Neither takes a username — registering creates a passkey and
 * nothing else, and signing in names no account, because passkeys are discoverable.
 *
 * Registration creates the account and its first project in the same step. An account with no project can
 * hold nothing, so there is no useful state in between.
 */
const auth = HttpApiGroup.make("auth")
  // No payload: an account's handle is derived from the id generated here, so there is nothing to supply
  // and nothing for a caller to pick. The handle comes back with the created account.
  .add(HttpApiEndpoint.post("registrationOptions", "/auth/registration/options", {
    success: CeremonyOptions,
    error: [Conflict, BadRequest],
  }))
  .add(HttpApiEndpoint.post("register", "/auth/registration", {
    // The username is not repeated: it is held with the challenge, so the account that gets created is
    // the one the options were issued for and cannot be switched between the two calls.
    payload: Schema.Struct({
      challenge: Schema.NonEmptyString,
      response: Schema.Unknown,
      /** Also approves this sign-in request for the new account (see `signInRequests`). */
      signInRequestId: Schema.optionalKey(Uuid),
    }),
    success: Schema.Struct({ account: Account, project: Project, session: IssuedSession }),
    error: [CeremonyRejected, Conflict, BadRequest, NotFound],
  }))
  .add(HttpApiEndpoint.post("signInOptions", "/auth/session/options", {
    success: CeremonyOptions,
    error: [BadRequest],
  }))
  .add(HttpApiEndpoint.post("signIn", "/auth/session", {
    payload: Schema.Struct({
      challenge: Schema.NonEmptyString,
      response: Schema.Unknown,
      /** Which project the session is for. Omitted means the caller's first project. */
      projectId: Schema.optionalKey(Uuid),
      /** Also approves this sign-in request, for the same account and project (see `signInRequests`). */
      signInRequestId: Schema.optionalKey(Uuid),
    }),
    success: IssuedSession,
    error: [CeremonyRejected, NotFound, BadRequest],
  }));

/**
 * Signing in a program on a person's machine, such as the Jive daemon, without its session passing through
 * the browser. The program opens a request and keeps `claimSecret`; it shows the person `confirmationCode`
 * and opens `loginUrl`; the login page shows the same code, and the person's passkey sign-in or registration
 * (with `signInRequestId`) approves the request; the program then claims it and receives a session minted at
 * that moment. A request lasts ten minutes and can be claimed once. Every way a request can be unusable
 * (unknown, expired, claimed, wrong secret) is the same `NotFound`.
 */
export const OpenedSignInRequest = Schema.Struct({
  requestId: Uuid,
  claimSecret: Schema.NonEmptyString,
  confirmationCode: Schema.NonEmptyString,
  loginUrl: Schema.NonEmptyString,
  expiresAt: Instant,
});

export const SignInRequestState = Schema.Struct({
  confirmationCode: Schema.NonEmptyString,
  status: Schema.Literals(["pending", "approved"]),
  expiresAt: Instant,
});

export const SignInRequestClaim = Schema.Union([
  Schema.Struct({ status: Schema.Literal("pending") }),
  Schema.Struct({ status: Schema.Literal("approved"), session: IssuedSession }),
]);

const signInRequests = HttpApiGroup.make("signInRequests")
  .add(HttpApiEndpoint.post("open", "/auth/sign-in-requests", { success: OpenedSignInRequest }))
  .add(HttpApiEndpoint.get("describe", "/auth/sign-in-requests/:requestId", {
    params: Schema.Struct({ requestId: Uuid }),
    success: SignInRequestState,
    error: [NotFound],
  }))
  .add(HttpApiEndpoint.post("claim", "/auth/sign-in-requests/:requestId/claim", {
    params: Schema.Struct({ requestId: Uuid }),
    payload: Schema.Struct({ claimSecret: Schema.NonEmptyString }),
    success: SignInRequestClaim,
    error: [NotFound],
  }));

/**
 * Step-up. A client asks for options by sending the statement it is about to display, built with the
 * `statements` helpers above; the server binds a challenge to that statement's hash and will only
 * accept the resulting signature on a request that produces the same statement.
 */
const stepUp = HttpApiGroup.make("stepUp")
  .add(HttpApiEndpoint.post("options", "/step-up/options", {
    payload: Schema.Struct({ statement: Schema.NonEmptyString }),
    success: CeremonyOptions,
    error: [BadRequest],
  }))
  .middleware(Authenticated);

const account = HttpApiGroup.make("account")
  .add(HttpApiEndpoint.get("get", "/account", {
    success: Schema.Struct({ account: Account, passkeys: Schema.Array(Passkey) }),
  }))
  .add(HttpApiEndpoint.post("addPasskeyOptions", "/account/passkeys/options", {
    success: CeremonyOptions,
    error: [BadRequest],
  }))
  .add(HttpApiEndpoint.post("addPasskey", "/account/passkeys", {
    payload: Schema.Struct({
      challenge: Schema.NonEmptyString,
      response: Schema.Unknown,
      stepUp: StepUp,
    }),
    success: Passkey,
    error: [CeremonyRejected, Forbidden, Conflict, BadRequest],
  }))
  .add(HttpApiEndpoint.post("removePasskey", "/account/passkeys/:credentialId/removal", {
    params: Schema.Struct({ credentialId: Schema.NonEmptyString }),
    payload: Schema.Struct({ stepUp: StepUp }),
    success: HttpApiSchema.NoContent,
    error: [Forbidden, NotFound, Conflict, BadRequest],
  }))
  .middleware(Authenticated);

const projects = HttpApiGroup.make("projects")
  .add(HttpApiEndpoint.get("list", "/projects", { success: Schema.Array(Membership) }))
  .add(HttpApiEndpoint.post("create", "/projects", {
    payload: Schema.Struct({ nickname: Schema.NonEmptyString }),
    success: Project,
    error: [Conflict, BadRequest],
  }))
  .add(HttpApiEndpoint.get("members", "/projects/:projectId/members", {
    params: Schema.Struct({ projectId: Uuid }),
    success: Schema.Array(Member),
    error: [Forbidden, NotFound],
  }))
  .add(HttpApiEndpoint.post("addMember", "/projects/:projectId/members", {
    params: Schema.Struct({ projectId: Uuid }),
    payload: Schema.Struct({ username: Schema.NonEmptyString, role: ProjectRole }),
    success: Member,
    error: [Forbidden, NotFound, Conflict],
  }))
  .add(HttpApiEndpoint.delete("removeMember", "/projects/:projectId/members/:accountId", {
    params: Schema.Struct({ projectId: Uuid, accountId: Uuid }),
    success: HttpApiSchema.NoContent,
    error: [Forbidden, NotFound, Conflict],
  }))
  .middleware(Authenticated);

/**
 * The registry of external system types. Global rather than per-project: a type names an interface
 * package, and two projects referring to the same package mean the same thing by it.
 */
const systemTypes = HttpApiGroup.make("systemTypes")
  .add(HttpApiEndpoint.get("list", "/system-types", { success: Schema.Array(SystemType) }))
  .add(HttpApiEndpoint.post("register", "/system-types", {
    payload: Schema.Struct({
      typeName: Schema.NonEmptyString,
      interfacePackageName: Schema.NonEmptyString,
      interfacePackageTag: Schema.NonEmptyString,
      stepUp: StepUp,
    }),
    success: SystemType,
    error: [Forbidden, Conflict, BadRequest],
  }))
  .middleware(Authenticated);

const integrations = HttpApiGroup.make("integrations")
  .add(HttpApiEndpoint.get("list", "/projects/:projectId/integrations", {
    params: Schema.Struct({ projectId: Uuid }),
    success: Schema.Array(Integration),
    error: [Forbidden, NotFound],
  }))
  .add(HttpApiEndpoint.post("create", "/projects/:projectId/integrations", {
    params: Schema.Struct({ projectId: Uuid }),
    payload: Schema.Struct({
      name: Schema.NonEmptyString,
      typeName: Schema.NonEmptyString,
      implementingPackageName: Schema.NonEmptyString,
      implementingPackageTag: Schema.NonEmptyString,
      stepUp: StepUp,
    }),
    success: Integration,
    error: [Forbidden, NotFound, Conflict, BadRequest],
  }))
  .add(HttpApiEndpoint.post("remove", "/projects/:projectId/integrations/:integrationId/removal", {
    params: Schema.Struct({ projectId: Uuid, integrationId: Uuid }),
    payload: Schema.Struct({ stepUp: StepUp }),
    success: HttpApiSchema.NoContent,
    error: [Forbidden, NotFound, BadRequest],
  }))
  .add(HttpApiEndpoint.get("connections", "/projects/:projectId/integrations/:integrationId/connections", {
    params: Schema.Struct({ projectId: Uuid, integrationId: Uuid }),
    success: Schema.Array(Connection),
    error: [Forbidden, NotFound],
  }))
  .add(HttpApiEndpoint.post("connect", "/projects/:projectId/integrations/:integrationId/connections", {
    params: Schema.Struct({ projectId: Uuid, integrationId: Uuid }),
    payload: Schema.Struct({
      metadata: ConnectionMetadata,
      /** The package-owned credential payload. Sealed before it is stored and never returned. */
      payload: Schema.NonEmptyString,
      /** True when this connection is one person's own credential rather than the project's. */
      personal: Schema.Boolean,
      sessionExpiresAt: Schema.NullOr(Instant),
      sessionIsRenewable: Schema.Boolean,
      stepUp: StepUp,
    }),
    success: Connection,
    error: [Forbidden, NotFound, BadRequest],
  }))
  .add(HttpApiEndpoint.post("disconnect", "/projects/:projectId/integrations/:integrationId/connections/:connectionId/removal", {
    params: Schema.Struct({ projectId: Uuid, integrationId: Uuid, connectionId: Uuid }),
    payload: Schema.Struct({ stepUp: StepUp }),
    success: HttpApiSchema.NoContent,
    error: [Forbidden, NotFound, BadRequest],
  }))
  .middleware(Authenticated);

/**
 * Sessions for agents and pipelines, minted by a person. Revocation is not step-up: taking authority
 * away must never be harder than granting it.
 */
const sessions = HttpApiGroup.make("sessions")
  .add(HttpApiEndpoint.get("list", "/projects/:projectId/sessions", {
    params: Schema.Struct({ projectId: Uuid }),
    success: Schema.Array(Session),
    error: [Forbidden, NotFound],
  }))
  .add(HttpApiEndpoint.post("mint", "/projects/:projectId/sessions", {
    params: Schema.Struct({ projectId: Uuid }),
    payload: Schema.Struct({
      actorKind: ActorKind,
      actorId: Schema.NonEmptyString,
      expiresInSeconds: Schema.Int,
      grants: Schema.Array(Grant),
      stepUp: StepUp,
    }),
    success: IssuedSession,
    error: [Forbidden, NotFound, BadRequest],
  }))
  .add(HttpApiEndpoint.delete("revoke", "/projects/:projectId/sessions/:sessionId", {
    params: Schema.Struct({ projectId: Uuid, sessionId: Uuid }),
    success: HttpApiSchema.NoContent,
    error: [Forbidden, NotFound],
  }))
  .middleware(Authenticated);

/**
 * Everything is served under `/api`, matching the prefix Cloudflare routes to the Worker ahead of
 * static assets — page routes and API routes then cannot collide.
 */
export const api = HttpApi.make("jive")
  .add(health)
  .add(auth)
  .add(signInRequests)
  .add(stepUp)
  .add(account)
  .add(projects)
  .add(systemTypes)
  .add(integrations)
  .add(sessions)
  .prefix("/api");
