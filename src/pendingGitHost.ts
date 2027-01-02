import { Option, pipe, Result, Schema } from "effect";
import type { ConnectorResourcePermission } from "./connectorResources";
import { ConnectorConnectDeclaration } from "./connectorSignIn";
import { ConvexServerFault, isFunctionNotFoundMessage } from "./convex/errors";

export const GitHostResourcePermissionSchema = pipe(
  Schema.Struct({
    provider: Schema.String,
    resourceType: Schema.String,
    label: Schema.String,
    description: Schema.String,
    maybePermissions: Schema.OptionFromOptionalKey(Schema.Array(Schema.String)),
    maybePermissionCapabilities: Schema.OptionFromOptionalKey(Schema.Record(Schema.String, Schema.Array(Schema.String))),
    maybeNeededFor: Schema.OptionFromOptionalKey(Schema.Array(Schema.String)),
  }),
  Schema.encodeKeys({
    maybePermissions: "permissions",
    maybePermissionCapabilities: "permissionCapabilities",
    maybeNeededFor: "neededFor",
  }),
);

export const GitHostOptionSchema = Schema.Struct({
  system: Schema.String,
  name: Schema.String,
  packageName: Schema.String,
  mount: Schema.String,
  connect: ConnectorConnectDeclaration,
  resourcePermissions: Schema.Array(GitHostResourcePermissionSchema),
});

export const PendingConnectionSchema = pipe(
  Schema.Struct({
    id: Schema.String,
    system: Schema.String,
    mount: Schema.String,
    packageName: Schema.String,
    account: Schema.Struct({ id: Schema.String, name: Schema.String }),
    expiresAt: Schema.Number,
    maybeAttachedOrganizationId: Schema.OptionFromOptionalKey(Schema.String),
  }),
  Schema.encodeKeys({ maybeAttachedOrganizationId: "attachedOrganizationId" }),
);

export const PendingRepositorySchema = Schema.Struct({
  owner: Schema.String,
  name: Schema.String,
  fullName: Schema.String,
  immutableId: Schema.String,
  ownerImmutableId: Schema.String,
  ownerType: Schema.Literals(["user", "organization"]),
  visibility: Schema.Literals(["public", "private"]),
  defaultBranch: Schema.String,
  url: Schema.String,
  canPush: Schema.Boolean,
});

/** `nextCursor` is where the next page starts. The last page has none, and neither has the one list of an older server. */
export const ListRepositoriesReplySchema = Schema.Union([
  pipe(
    Schema.Struct({
      status: Schema.Literal("ok"),
      account: Schema.Struct({ id: Schema.String, name: Schema.String }),
      repositories: Schema.Array(PendingRepositorySchema),
      maybeNextCursor: Schema.OptionFromOptionalKey(Schema.String),
    }),
    Schema.encodeKeys({ maybeNextCursor: "nextCursor" }),
  ),
  Schema.Struct({
    status: Schema.Literal("refused"),
    reason: Schema.String,
  }),
]);

export type GitHostConnectorOption = typeof GitHostOptionSchema.Type;
export type PendingGitHostConnection = typeof PendingConnectionSchema.Type;
export type PendingRepository = typeof PendingRepositorySchema.Type;
export type ListPendingRepositoriesReply = typeof ListRepositoriesReplySchema.Type;

export const decodePendingOptions = Schema.decodeUnknownResult(Schema.Array(GitHostOptionSchema));
export const decodePendingConnections = Schema.decodeUnknownResult(Schema.Array(PendingConnectionSchema));
export const decodeRepositoriesReply = Schema.decodeUnknownSync(ListRepositoriesReplySchema);

const MISSING_PENDING_GIT_HOST_PATTERN = /Could not find public function for ['"]pendingGitHostConnections:/;

/** True when an older `@jive-sh/server` deployment (pre-`0.74.0`) does not expose `pendingGitHostConnections:*`. */
export const isMissingPendingGitHostFunction = (cause: unknown): boolean => {
  if (cause instanceof ConvexServerFault && cause.kind === "functionNotFound") {
    return cause.cause instanceof Error ? MISSING_PENDING_GIT_HOST_PATTERN.test(cause.cause.message) || isFunctionNotFoundMessage(cause.cause.message) : true;
  }
  return cause instanceof Error && MISSING_PENDING_GIT_HOST_PATTERN.test(cause.message);
};

/**
 * The resource types a person chooses from before signing in to a Git host. None on an older server, which asks the Git host
 * for fixed permissions whatever is chosen, and doesn't say what each resource type allows or what needs it.
 */
export const getSelectableResources = ({
  resourcePermissions,
}: Pick<GitHostConnectorOption, "resourcePermissions">): Option.Option<ReadonlyArray<ConnectorResourcePermission>> =>
  Option.filter(
    Option.all(
      resourcePermissions.map(({ maybePermissions, maybePermissionCapabilities, maybeNeededFor, ...resource }) =>
        Option.map(Option.all({ permissions: maybePermissions, neededFor: maybeNeededFor }), (declared): ConnectorResourcePermission => ({
          ...resource,
          ...declared,
          permissionCapabilities: Option.getOrElse(maybePermissionCapabilities, () => ({})),
          maybeNeededBy: Option.none(),
        })),
      ),
    ),
    (resources) => resources.length > 0,
  );

/** Returns live, unattached pending connections for the given `git-host` system. */
export const unattachedPendingConnections = (connections: ReadonlyArray<PendingGitHostConnection>, system: string): ReadonlyArray<PendingGitHostConnection> =>
  connections.filter((connection) => connection.system === system && Option.isNone(connection.maybeAttachedOrganizationId));

/**
 * Derives a valid lowercase hyphenated default organization slug from `<owner>-<repo>`,
 * matching `@jive-sh/server`'s organization naming rule (3 to 64 lowercase letters, digits, and inner hyphens).
 */
export function suggestOrganizationName(owner: string, repo: string): string {
  const slug = `${owner}-${repo}`
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, "-")
    .replace(/^-+/, "")
    .replace(/-+$/, "");
  return slug.slice(0, 64).replace(/-+$/, "");
}

/** Filters repositories to writable ones (`canPush: true`) matching the optional search query. */
export function filterWritableRepositories(repositories: ReadonlyArray<PendingRepository>, query: string): ReadonlyArray<PendingRepository> {
  const normalized = query.trim().toLowerCase();
  return repositories.filter((repo) => repo.canPush && (normalized === "" || repo.fullName.toLowerCase().includes(normalized)));
}

/** Adds a page after the repositories already loaded, which stay as they are, without the ones it repeats. */
export function addRepositories(loaded: ReadonlyArray<PendingRepository>, page: ReadonlyArray<PendingRepository>): ReadonlyArray<PendingRepository> {
  const known = new Set(loaded.map(({ immutableId }) => immutableId));
  const added = page.filter(({ immutableId }) => {
    const isNew = !known.has(immutableId);
    known.add(immutableId);
    return isNew;
  });
  return [...loaded, ...added];
}

/** Validates whether an organization name matches the server's 3-64 lowercase slug format. */
export const isValidOrganizationSlug = (name: string): boolean => /^[a-z0-9](?:[a-z0-9-]{1,62}[a-z0-9])$/.test(name);

export const repositoryInputOf = (repo: PendingRepository) => ({
  owner: repo.owner,
  name: repo.name,
  immutableId: repo.immutableId,
  ownerImmutableId: repo.ownerImmutableId,
});

export const maybeFirstOption = (options: ReadonlyArray<GitHostConnectorOption>): Option.Option<GitHostConnectorOption> =>
  options.length === 1 ? Option.fromUndefinedOr(options[0]) : Option.none();

export const decodePendingConnectionsResult = (
  raw: ReadonlyArray<typeof PendingConnectionSchema.Encoded>,
): Result.Result<ReadonlyArray<PendingGitHostConnection>, Error> => decodePendingConnections(raw);
