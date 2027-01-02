import { describe, expect, test } from "bun:test";
import { Option } from "effect";
import { AccessTokenRefused, AccessTokenUnreachable, ConnectionLost, ConvexNetworkError, ConvexRefusal, ConvexServerFault } from "./convex/errors";
import { ConvexError } from "./convex/functions";
import { LiveRead } from "./convex/liveRead";
import {
  defaultTeamsForNewUser,
  derivedServerRole,
  isLastAdminError,
  isMissingTeamsFunction,
  OrganizationTeamsViewState,
  organizationTeamsViewState,
  rethrowTeamProblem,
  teamsForAccount,
  toggleTeamSelection,
  type OrganizationTeamMembership,
  type OrganizationTeamMembershipsState,
} from "./organizationTeams";
import { Problem, serverUnavailableProblem } from "./problem";

describe("isMissingTeamsFunction", () => {
  test("returns true only for an explicit missing teams:listMemberships signal", () => {
    expect(isMissingTeamsFunction(new Error("Could not find public function for 'teams:listMemberships'"))).toBe(true);
    expect(isMissingTeamsFunction(new Error("[CONVEX Q(teams:listMemberships)] Could not find public function for 'teams:listMemberships'."))).toBe(true);
    expect(
      isMissingTeamsFunction(
        new ConvexServerFault({
          server: "organization:acme",
          kind: "functionNotFound",
          cause: new Error("Could not find public function for 'teams:listMemberships'"),
        }),
      ),
    ).toBe(true);
    expect(isMissingTeamsFunction(new ConvexServerFault({ server: "organization:acme", kind: "functionNotFound", cause: "missing" }))).toBe(true);
    expect(
      isMissingTeamsFunction(
        new ConvexServerFault({
          server: "organization:acme",
          kind: "functionNotFound",
          cause: new Error("Could not find public function"),
        }),
      ),
    ).toBe(true);
  });

  test("returns false for unrelated missing functions, transient faults, network errors, refusals, and unavailable servers", () => {
    expect(isMissingTeamsFunction(new Error("Could not find public function for 'keys:sshPublicKey'"))).toBe(false);
    expect(
      isMissingTeamsFunction(
        new ConvexServerFault({
          server: "organization:acme",
          kind: "functionNotFound",
          cause: new Error("Could not find public function for 'keys:sshPublicKey'"),
        }),
      ),
    ).toBe(false);
    expect(
      isMissingTeamsFunction(
        new ConvexServerFault({
          server: "organization:acme",
          kind: "serverError",
          cause: new Error("[Request ID: 0a1b] Server Error"),
        }),
      ),
    ).toBe(false);
    expect(isMissingTeamsFunction(new ConvexServerFault({ server: "organization:acme", kind: "unexpected", cause: new Error("boom") }))).toBe(false);
    expect(isMissingTeamsFunction(new ConvexNetworkError({ server: "organization:acme", cause: new TypeError("Failed to fetch") }))).toBe(false);
    expect(isMissingTeamsFunction(new AccessTokenUnreachable({ cause: new TypeError("Failed to fetch") }))).toBe(false);
    expect(isMissingTeamsFunction(new AccessTokenRefused({ cause: new ConvexError("Refused") }))).toBe(false);
    expect(isMissingTeamsFunction(new ConnectionLost())).toBe(false);
    expect(isMissingTeamsFunction(new ConvexRefusal({ server: "organization:acme", data: "Not a member", cause: "x" }))).toBe(false);
    expect(isMissingTeamsFunction(new TypeError("Network request failed"))).toBe(false);
    expect(isMissingTeamsFunction(serverUnavailableProblem("teams"))).toBe(false);
  });
});

describe("organizationTeamsViewState", () => {
  const emptyState: OrganizationTeamMembershipsState = { teams: [], memberships: [], callerTeams: [], canManage: true };
  const populatedState: OrganizationTeamMembershipsState = {
    teams: [{ name: "admin", maybeDescription: Option.none(), isDefault: false, capabilities: [], passkeys: [], resourceGrants: [] }],
    memberships: [{ account: "acc_owner", teams: ["admin"] }],
    callerTeams: ["admin"],
    canManage: true,
  };

  test("distinguishes pending, confirmed legacy, failed, empty, populated, and saved reads", () => {
    expect(organizationTeamsViewState(LiveRead.Loading())).toEqual(OrganizationTeamsViewState.Pending());

    const missing = new ConvexServerFault({
      server: "organization:acme",
      kind: "functionNotFound",
      cause: new Error("Could not find public function for 'teams:listMemberships'"),
    });
    expect(organizationTeamsViewState(LiveRead.Failed({ error: missing }))).toEqual(OrganizationTeamsViewState.Legacy());
    expect(organizationTeamsViewState(LiveRead.Failed({ error: new Error("Could not find public function for 'teams:listMemberships'") }))).toEqual(
      OrganizationTeamsViewState.Legacy(),
    );

    const networkError = new TypeError("Network request failed");
    expect(organizationTeamsViewState(LiveRead.Failed({ error: networkError }))).toEqual(OrganizationTeamsViewState.Failed({ error: networkError }));
    const serverError = new ConvexServerFault({ server: "organization:acme", kind: "serverError", cause: new Error("[Request ID: 0a1b] Server Error") });
    expect(organizationTeamsViewState(LiveRead.Failed({ error: serverError }))).toEqual(OrganizationTeamsViewState.Failed({ error: serverError }));
    const unavailable = serverUnavailableProblem("teams");
    expect(organizationTeamsViewState(LiveRead.Failed({ error: unavailable }))).toEqual(OrganizationTeamsViewState.Failed({ error: unavailable }));

    expect(organizationTeamsViewState(LiveRead.Live({ data: emptyState }))).toEqual(OrganizationTeamsViewState.Ready({ data: emptyState, isSaved: false }));
    expect(organizationTeamsViewState(LiveRead.Live({ data: populatedState }))).toEqual(
      OrganizationTeamsViewState.Ready({ data: populatedState, isSaved: false }),
    );
    expect(organizationTeamsViewState(LiveRead.Saved({ data: populatedState }))).toEqual(
      OrganizationTeamsViewState.Ready({ data: populatedState, isSaved: true }),
    );
    expect(organizationTeamsViewState(LiveRead.Saved({ data: emptyState }))).toEqual(OrganizationTeamsViewState.Ready({ data: emptyState, isSaved: true }));
  });
});

describe("toggleTeamSelection", () => {
  test("adds a team in sorted order when not selected", () => {
    expect(toggleTeamSelection(["engineering"], "admin")).toEqual(["admin", "engineering"]);
    expect(toggleTeamSelection([], "support")).toEqual(["support"]);
  });

  test("removes a team when already selected", () => {
    expect(toggleTeamSelection(["admin", "engineering"], "admin")).toEqual(["engineering"]);
    expect(toggleTeamSelection(["support"], "support")).toEqual([]);
  });

  test("deduplicates existing entries and does not mutate input", () => {
    const input = ["support", "support", "engineering"];
    expect(toggleTeamSelection(input, "admin")).toEqual(["admin", "engineering", "support"]);
    expect(input).toEqual(["support", "support", "engineering"]);
  });
});

describe("teamsForAccount", () => {
  test("shows admin for an owner when no admin memberships exist in the database yet", () => {
    expect(teamsForAccount([], Option.some("acc_owner"), "owner")).toEqual(["admin"]);
    expect(teamsForAccount([], Option.none(), "owner")).toEqual(["admin"]);
    expect(teamsForAccount([{ account: "acc_member", teams: ["engineering"] }], Option.some("acc_owner"), "owner")).toEqual(["admin"]);
  });

  test("combines existing non-admin teams with bootstrap admin for an owner before any admin row exists", () => {
    const memberships: ReadonlyArray<OrganizationTeamMembership> = [{ account: "acc_owner", teams: ["engineering"] }];
    expect(teamsForAccount(memberships, Option.some("acc_owner"), "owner")).toEqual(["admin", "engineering"]);
  });

  test("does not grant bootstrap admin to a member", () => {
    expect(teamsForAccount([], Option.some("acc_member"), "member")).toEqual([]);
    expect(teamsForAccount([{ account: "acc_member", teams: ["engineering"] }], Option.some("acc_member"), "member")).toEqual(["engineering"]);
  });

  test("treats database memberships as authoritative once any admin exists", () => {
    const memberships: ReadonlyArray<OrganizationTeamMembership> = [
      { account: "acc_admin", teams: ["admin"] },
      { account: "acc_other", teams: ["support", "engineering"] },
    ];
    expect(teamsForAccount(memberships, Option.some("acc_admin"), "owner")).toEqual(["admin"]);
    expect(teamsForAccount(memberships, Option.some("acc_other"), "owner")).toEqual(["engineering", "support"]);
    expect(teamsForAccount(memberships, Option.some("acc_unassigned_owner"), "owner")).toEqual([]);
    expect(teamsForAccount(memberships, Option.none(), "owner")).toEqual([]);
  });
});

describe("derivedServerRole", () => {
  test("returns owner iff admin is included", () => {
    expect(derivedServerRole(["admin"])).toBe("owner");
    expect(derivedServerRole(["engineering", "admin"])).toBe("owner");
    expect(derivedServerRole(["engineering", "support"])).toBe("member");
    expect(derivedServerRole([])).toBe("member");
  });
});

describe("defaultTeamsForNewUser", () => {
  test("defaults to admin when admin is the only declared team", () => {
    expect(defaultTeamsForNewUser([{ name: "admin" }])).toEqual(["admin"]);
  });

  test("defaults to empty when multiple teams exist or admin is not the sole team", () => {
    expect(defaultTeamsForNewUser([{ name: "admin" }, { name: "engineering" }])).toEqual([]);
    expect(defaultTeamsForNewUser([])).toEqual([]);
  });
});

describe("isLastAdminError", () => {
  test("detects raw ConvexError, typed ConvexRefusal, and mapped Problem", () => {
    expect(
      isLastAdminError(
        new Problem({
          why: "An organization must keep at least one admin.",
          recoveryAction: "Add another member to the admin team before making this change.",
        }),
      ),
    ).toBe(true);
    const raw = new ConvexError({ tag: "LastAdminRefused", message: "An organization keeps at least one member in the admin team." });
    expect(isLastAdminError(raw)).toBe(true);
    expect(isLastAdminError(new ConvexRefusal({ server: "organization:acme", data: raw.data, cause: raw }))).toBe(true);
    expect(isLastAdminError(new Problem({ why: "Only organization admins can manage teams.", recoveryAction: "Ask an admin to make this change." }))).toBe(
      false,
    );
    expect(isLastAdminError(new Error("Offline"))).toBe(false);
  });
});

describe("rethrowTeamProblem", () => {
  test("maps tagged ConvexErrors and ConvexRefusals to structured Problems and rethrows unknown errors unchanged", () => {
    const catchProblem = (cause: unknown): Problem => {
      try {
        rethrowTeamProblem(cause);
      } catch (thrown) {
        if (thrown instanceof Problem) return thrown;
        throw thrown;
      }
    };
    expect(catchProblem(new ConvexError({ tag: "LastAdminRefused" })).why).toMatch(/at least one admin/i);
    expect(catchProblem(new ConvexRefusal({ server: "organization:acme", data: { tag: "TeamAccessRefused" }, cause: "x" })).why).toMatch(
      /organization admins/i,
    );
    expect(catchProblem(new ConvexError({ tag: "TeamNotFound" })).why).toMatch(/doesn’t exist/i);
    expect(catchProblem(new ConvexError({ tag: "TeamInputRefused" })).why).toMatch(/couldn’t be matched/i);
    const other = new Error("Offline");
    expect(() => rethrowTeamProblem(other)).toThrow(other);
  });
});
