import { Array as Arr, Data, Match, Option, pipe, Schema } from "effect";
import { ConvexServerFault, unwrapConvexErrorData } from "./convex/errors";
import type { LiveRead } from "./convex/liveRead";
import type { Role } from "./organizationUsersData";
import { Problem, type ErrorDetail } from "./problem";

/**
 * Pure types and helpers for organization team memberships (defined in IaC in `jive-abstract-organization` and
 * stored on each organization's own Convex server). Kept free of React Native imports so unit tests can import it
 * directly under Bun.
 */

export const ADMIN_TEAM = "admin";

export const OrganizationTeamPasskeyPermissionSchema = Schema.Struct({
  kind: Schema.Literal("passkey"),
  rpId: Schema.String,
  action: Schema.Literals(["read", "sign"]),
});

export const OrganizationTeamResourceGrantSchema = pipe(
  Schema.Struct({
    kind: Schema.Literal("resource"),
    provider: Schema.String,
    resourceType: Schema.String,
    module: Schema.String,
    connectorMount: Schema.String,
    instance: Schema.String,
    maybeImmutableId: Schema.OptionFromOptionalKey(Schema.String),
    maybeResourceName: Schema.OptionFromOptionalKey(Schema.String),
    permissions: Schema.Array(Schema.String),
  }),
  Schema.encodeKeys({ maybeImmutableId: "immutableId", maybeResourceName: "resourceName" }),
);

export const OrganizationTeamSummarySchema = pipe(
  Schema.Struct({
    name: Schema.String,
    maybeDescription: Schema.OptionFromOptionalKey(Schema.String),
    isDefault: Schema.Boolean,
    capabilities: Schema.Array(Schema.String),
    passkeys: Schema.Array(OrganizationTeamPasskeyPermissionSchema),
    resourceGrants: Schema.Array(OrganizationTeamResourceGrantSchema),
  }),
  Schema.encodeKeys({ maybeDescription: "description" }),
);

export const OrganizationTeamMembershipSchema = Schema.Struct({
  account: Schema.String,
  teams: Schema.Array(Schema.String),
});

export const OrganizationTeamMembershipsStateSchema = Schema.Struct({
  teams: Schema.Array(OrganizationTeamSummarySchema),
  memberships: Schema.Array(OrganizationTeamMembershipSchema),
  callerTeams: Schema.Array(Schema.String),
  canManage: Schema.Boolean,
});

export type OrganizationTeamPasskeyPermission = typeof OrganizationTeamPasskeyPermissionSchema.Type;
export type OrganizationTeamResourceGrant = typeof OrganizationTeamResourceGrantSchema.Type;
export type OrganizationTeamSummary = typeof OrganizationTeamSummarySchema.Type;
export type OrganizationTeamMembership = typeof OrganizationTeamMembershipSchema.Type;
export type OrganizationTeamMembershipsState = typeof OrganizationTeamMembershipsStateSchema.Type;

const MISSING_TEAMS_FUNCTION_PATTERN = /could not find public function for ['"]teams:listMemberships['"]/i;
const NAMED_FUNCTION_PATTERN = /for ['"][^'"]+['"]/i;

/**
 * True only when an older organization Convex server explicitly reports that `teams:listMemberships` does not exist.
 * Transient outages, network errors, access refusals, decode failures, and missing server configurations return false
 * so unresolved states never fall back to legacy owner/member controls.
 */
export const isMissingTeamsFunction = (cause: unknown): boolean => {
  if (cause instanceof ConvexServerFault && cause.kind === "functionNotFound") {
    return cause.cause instanceof Error ? MISSING_TEAMS_FUNCTION_PATTERN.test(cause.cause.message) || !NAMED_FUNCTION_PATTERN.test(cause.cause.message) : true;
  }
  return cause instanceof Error && MISSING_TEAMS_FUNCTION_PATTERN.test(cause.message);
};

/**
 * Explicit Teams tab mode derived from the organization server's `teams:listMemberships` read:
 * - `Pending`: no answer yet and no saved copy;
 * - `Legacy`: confirmed older organization server explicitly missing `teams:listMemberships`;
 * - `Failed`: read failed without a saved copy for any reason other than a missing Teams function;
 * - `Ready`: valid Teams-capable server state (empty or populated team list, live or saved copy).
 */
export type OrganizationTeamsViewState = Data.TaggedEnum<{
  Pending: {};
  Legacy: {};
  Failed: { readonly error: Error };
  Ready: { readonly data: OrganizationTeamMembershipsState; readonly isSaved: boolean };
}>;
export const OrganizationTeamsViewState = Data.taggedEnum<OrganizationTeamsViewState>();

/** Maps a `LiveRead` of `teams:listMemberships` into its explicit Teams tab state. */
export const organizationTeamsViewState = (read: LiveRead<OrganizationTeamMembershipsState>): OrganizationTeamsViewState =>
  pipe(
    Match.value(read),
    Match.tag("Loading", (): OrganizationTeamsViewState => OrganizationTeamsViewState.Pending()),
    Match.tag("Live", ({ data }): OrganizationTeamsViewState => OrganizationTeamsViewState.Ready({ data, isSaved: false })),
    Match.tag("Saved", ({ data }): OrganizationTeamsViewState => OrganizationTeamsViewState.Ready({ data, isSaved: true })),
    Match.tag("Failed", ({ error }): OrganizationTeamsViewState =>
      isMissingTeamsFunction(error) ? OrganizationTeamsViewState.Legacy() : OrganizationTeamsViewState.Failed({ error }),
    ),
    Match.exhaustive,
  );

const LAST_ADMIN_DETAIL: ErrorDetail = {
  why: "An organization must keep at least one admin.",
  recoveryAction: "Add another member to the admin team before making this change.",
};

const TEAM_ERROR_DETAILS: ReadonlyArray<{ readonly tag: string; readonly detail: ErrorDetail }> = [
  { tag: "LastAdminRefused", detail: LAST_ADMIN_DETAIL },
  {
    tag: "TeamAccessRefused",
    detail: { why: "Only organization admins can manage teams.", recoveryAction: "Ask an admin to make this change." },
  },
  {
    tag: "TeamNotFound",
    detail: { why: "That team doesn’t exist in this organization anymore.", recoveryAction: "Refresh the page to see current teams." },
  },
  {
    tag: "TeamInputRefused",
    detail: { why: "That account couldn’t be matched in this organization.", recoveryAction: "Refresh the members list and try again." },
  },
];

const readErrorTag = Schema.decodeUnknownOption(Schema.Struct({ tag: Schema.String }));

const getTeamErrorTag = (cause: unknown): Option.Option<string> =>
  pipe(
    unwrapConvexErrorData(cause),
    Option.flatMap(readErrorTag),
    Option.map(({ tag }) => tag),
  );

export const isLastAdminError = (cause: unknown): boolean =>
  (cause instanceof Problem && cause.why === LAST_ADMIN_DETAIL.why) || Option.contains(getTeamErrorTag(cause), "LastAdminRefused");

export function rethrowTeamProblem(cause: unknown): never {
  const maybeDetail = pipe(
    getTeamErrorTag(cause),
    Option.flatMap((tag) => Arr.findFirst(TEAM_ERROR_DETAILS, (entry) => entry.tag === tag)),
    Option.map(({ detail }) => detail),
  );
  if (Option.isSome(maybeDetail)) throw new Problem(maybeDetail.value);
  throw cause;
}

/** Toggles `team` in `selected`, returning a deduplicated, sorted list of team names. */
export function toggleTeamSelection(selected: ReadonlyArray<string>, team: string): ReadonlyArray<string> {
  const next = new Set(selected);
  if (next.has(team)) next.delete(team);
  else next.add(team);
  return [...next].sort();
}

/**
 * Effective teams for a user row: reads their DB membership rows, and applies bootstrap safety (matching
 * `jive-abstract-organization`'s `resolvePersonTeams`) so while zero `admin` rows exist in the DB, an `"owner"` is
 * shown in `admin`.
 */
export function teamsForAccount(
  memberships: ReadonlyArray<OrganizationTeamMembership>,
  maybeAccountId: Option.Option<string>,
  role: Role,
): ReadonlyArray<string> {
  const maybeEntry = Option.flatMap(maybeAccountId, (accountId) => Arr.findFirst(memberships, (membership) => membership.account === accountId));
  const effective = new Set(Option.match(maybeEntry, { onNone: () => [], onSome: ({ teams }) => teams }));
  const hasAdmins = memberships.some((membership) => membership.teams.includes(ADMIN_TEAM));
  if (!hasAdmins && role === "owner") effective.add(ADMIN_TEAM);
  return [...effective].sort();
}

/** Server role to mirror on `@jive-sh/server` for a user's assigned teams (`admin` -> `"owner"`, else `"member"`). */
export function derivedServerRole(teams: ReadonlyArray<string>): Role {
  return teams.includes(ADMIN_TEAM) ? "owner" : "member";
}

/** Default teams pre-selected when adding a new user: `["admin"]` when `admin` is the only declared team, else `[]`. */
export function defaultTeamsForNewUser(teams: ReadonlyArray<Pick<OrganizationTeamSummary, "name">>): ReadonlyArray<string> {
  return teams.length === 1 && Option.exists(Arr.head(teams), ({ name }) => name === ADMIN_TEAM) ? [ADMIN_TEAM] : [];
}
