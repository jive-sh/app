import { Array as Arr, Option, pipe, Schema } from "effect";
import { ConvexError } from "./convex/functions";
import type { Role } from "./organizationUsersData";
import { Problem } from "./problem";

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

const TEAM_ERROR_LABELS: ReadonlyArray<{ readonly tag: string; readonly label: string }> = [
  { tag: "LastAdminRefused", label: "Last admin" },
  { tag: "TeamAccessRefused", label: "Not allowed" },
  { tag: "TeamNotFound", label: "Unknown team" },
  { tag: "TeamInputRefused", label: "Invalid account" },
];

const readErrorTag = Schema.decodeUnknownOption(Schema.Struct({ tag: Schema.String }));

const getTeamErrorTag = (cause: unknown): Option.Option<string> =>
  cause instanceof ConvexError ? Option.map(readErrorTag(cause.data), ({ tag }) => tag) : Option.none();

export const isLastAdminError = (cause: unknown): boolean =>
  (cause instanceof Problem && cause.label === "Last admin") || Option.contains(getTeamErrorTag(cause), "LastAdminRefused");

export function rethrowTeamProblem(cause: unknown): never {
  const maybeLabel = pipe(
    getTeamErrorTag(cause),
    Option.flatMap((tag) => Arr.findFirst(TEAM_ERROR_LABELS, (entry) => entry.tag === tag)),
    Option.map(({ label }) => label),
  );
  if (Option.isSome(maybeLabel)) throw new Problem(maybeLabel.value);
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
