import { describe, expect, test } from "bun:test";
import { Option } from "effect";
import { ConvexError } from "./convex/functions";
import {
  defaultTeamsForNewUser,
  derivedServerRole,
  isLastAdminError,
  rethrowTeamProblem,
  teamsForAccount,
  toggleTeamSelection,
  type OrganizationTeamMembership,
} from "./organizationTeams";
import { Problem } from "./problem";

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
  test("detects both raw ConvexError and mapped Problem", () => {
    expect(isLastAdminError(new Problem("Last admin"))).toBe(true);
    expect(isLastAdminError(new ConvexError({ tag: "LastAdminRefused", message: "An organization keeps at least one member in the admin team." }))).toBe(true);
    expect(isLastAdminError(new Problem("Not allowed"))).toBe(false);
    expect(isLastAdminError(new Error("Offline"))).toBe(false);
  });
});

describe("rethrowTeamProblem", () => {
  test("maps tagged ConvexErrors to Problem labels and rethrows unknown errors unchanged", () => {
    expect(() => rethrowTeamProblem(new ConvexError({ tag: "LastAdminRefused" }))).toThrow(new Problem("Last admin"));
    expect(() => rethrowTeamProblem(new ConvexError({ tag: "TeamAccessRefused" }))).toThrow(new Problem("Not allowed"));
    expect(() => rethrowTeamProblem(new ConvexError({ tag: "TeamNotFound" }))).toThrow(new Problem("Unknown team"));
    expect(() => rethrowTeamProblem(new ConvexError({ tag: "TeamInputRefused" }))).toThrow(new Problem("Invalid account"));
    const other = new Error("Offline");
    expect(() => rethrowTeamProblem(other)).toThrow(other);
  });
});
