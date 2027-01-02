import { Schema } from "effect";
import { organizationCalls } from "./convex";
import { makeFunctionReference } from "./convex/functions";
import { type LiveRead, useDecodedRead, useOrganizationQuery } from "./liveQueries";
import {
  ADMIN_TEAM,
  defaultTeamsForNewUser,
  derivedServerRole,
  isLastAdminError,
  isMissingTeamsFunction,
  OrganizationTeamMembershipsStateSchema,
  OrganizationTeamsViewState,
  organizationTeamsViewState,
  rethrowTeamProblem,
  teamsForAccount,
  toggleTeamSelection,
  type OrganizationTeamMembership,
  type OrganizationTeamMembershipsState,
  type OrganizationTeamPasskeyPermission,
  type OrganizationTeamResourceGrant,
  type OrganizationTeamSummary,
} from "./organizationTeams";
import { serverUnavailableProblem } from "./problem";
import type { Organization } from "./session";

/**
 * Organization teams and user-to-team memberships stored on the organization's own Convex server
 * (`teams:listMemberships`, `teams:setMemberTeams`, `teams:removeMember` from `jive-abstract-organization`).
 */

export {
  ADMIN_TEAM,
  defaultTeamsForNewUser,
  derivedServerRole,
  isLastAdminError,
  isMissingTeamsFunction,
  OrganizationTeamsViewState,
  organizationTeamsViewState,
  teamsForAccount,
  toggleTeamSelection,
};
export type {
  OrganizationTeamMembership,
  OrganizationTeamMembershipsState,
  OrganizationTeamPasskeyPermission,
  OrganizationTeamResourceGrant,
  OrganizationTeamSummary,
};

type OrganizationServer = Pick<Organization, "name" | "convexServer">;

/** What is shown when Jive records no server for the organization. */
export const TEAMS_UNAVAILABLE = serverUnavailableProblem("teams");

const listMemberships = makeFunctionReference<"query", Record<string, never>, typeof OrganizationTeamMembershipsStateSchema.Encoded>("teams:listMemberships");
const setMemberTeamsMutation = makeFunctionReference<
  "mutation",
  { account: string; teams: ReadonlyArray<string> },
  { account: string; teams: ReadonlyArray<string> }
>("teams:setMemberTeams");
const removeMemberMutation = makeFunctionReference<"mutation", { account: string }, unknown>("teams:removeMember");

const readMemberships = Schema.decodeUnknownResult(OrganizationTeamMembershipsStateSchema);

/** Live query of the organization's declared teams and user memberships from its own Convex server. */
export const useOrganizationTeams = (organization: OrganizationServer, enabled = true): LiveRead<OrganizationTeamMembershipsState> =>
  useDecodedRead(useOrganizationQuery(organization, { query: listMemberships, args: enabled ? {} : "skip", unavailable: TEAMS_UNAVAILABLE }), readMemberships);

/** Replaces `account`'s assigned teams on the organization's Convex server. */
export async function setMemberTeams(input: {
  readonly organization: OrganizationServer;
  readonly account: string;
  readonly teams: ReadonlyArray<string>;
}): Promise<{ readonly account: string; readonly teams: ReadonlyArray<string> }> {
  try {
    return await organizationCalls(input.organization, TEAMS_UNAVAILABLE).mutation(setMemberTeamsMutation, {
      account: input.account,
      teams: [...input.teams],
    });
  } catch (cause) {
    rethrowTeamProblem(cause);
  }
}

/** Removes all team membership rows for `account` on the organization's Convex server. */
export async function removeMemberTeams(input: { readonly organization: OrganizationServer; readonly account: string }): Promise<void> {
  try {
    await organizationCalls(input.organization, TEAMS_UNAVAILABLE).mutation(removeMemberMutation, { account: input.account });
  } catch (cause) {
    rethrowTeamProblem(cause);
  }
}
