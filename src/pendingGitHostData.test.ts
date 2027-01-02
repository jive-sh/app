import { describe, expect, test } from "bun:test";
import { Option } from "effect";
import { ConvexServerFault } from "./convex/errors";
import {
  addRepositories,
  decodeRepositoriesReply,
  filterWritableRepositories,
  isMissingPendingGitHostFunction,
  isValidOrganizationSlug,
  repositoryInputOf,
  suggestOrganizationName,
  unattachedPendingConnections,
  type PendingGitHostConnection,
  type PendingRepository,
} from "./pendingGitHost";

const BASE_REPO: PendingRepository = {
  owner: "Acme-Org",
  name: "Platform_Infra",
  fullName: "Acme-Org/Platform_Infra",
  immutableId: "101",
  ownerImmutableId: "202",
  ownerType: "organization",
  visibility: "private",
  defaultBranch: "main",
  url: "https://github.com/Acme-Org/Platform_Infra",
  canPush: true,
};

describe("pendingGitHostData", () => {
  test("suggests a valid lowercase hyphenated slug from owner and repo", () => {
    expect(suggestOrganizationName("Acme-Org", "Platform_Infra")).toBe("acme-org-platform-infra");
    expect(suggestOrganizationName("alex", "my.org")).toBe("alex-my-org");
    expect(suggestOrganizationName("___", "a--b")).toBe("a-b");
    const longSlug = suggestOrganizationName("owner-with-very-long-name", "repository-with-an-even-longer-name-exceeding-sixty-four-characters");
    expect(longSlug.length).toBeLessThanOrEqual(64);
    expect(longSlug.endsWith("-")).toBe(false);
    expect(isValidOrganizationSlug(longSlug)).toBe(true);
  });

  test("filters repositories to writable ones matching the search query", () => {
    const writable: PendingRepository = BASE_REPO;
    const readOnly: PendingRepository = { ...BASE_REPO, immutableId: "102", name: "readonly", fullName: "Acme-Org/readonly", canPush: false };
    const other: PendingRepository = { ...BASE_REPO, immutableId: "103", owner: "alex", name: "starter", fullName: "alex/starter", canPush: true };
    expect(filterWritableRepositories([writable, readOnly, other], "")).toEqual([writable, other]);
    expect(filterWritableRepositories([writable, readOnly, other], "starter")).toEqual([other]);
    expect(filterWritableRepositories([writable, readOnly, other], "readonly")).toEqual([]);
  });

  test("reads where the next page starts, and none from the last page", () => {
    const page = { status: "ok", account: { id: "1", name: "fixture" }, repositories: [BASE_REPO] };
    expect(decodeRepositoriesReply({ ...page, nextCursor: "c2" })).toEqual({ ...page, status: "ok", maybeNextCursor: Option.some("c2") });
    expect(decodeRepositoriesReply(page)).toEqual({ ...page, status: "ok", maybeNextCursor: Option.none() });
  });

  test("adds a page after the loaded repositories, without the ones it repeats", () => {
    const second: PendingRepository = { ...BASE_REPO, immutableId: "102", name: "second", fullName: "Acme-Org/second" };
    const renamed: PendingRepository = { ...BASE_REPO, name: "renamed", fullName: "Acme-Org/renamed" };
    expect(addRepositories([BASE_REPO], [renamed, second, second])).toEqual([BASE_REPO, second]);
    expect(addRepositories([BASE_REPO], [])).toEqual([BASE_REPO]);
  });

  test("selects only unattached pending connections for the active git-host system", () => {
    const connections: ReadonlyArray<PendingGitHostConnection> = [
      {
        id: "p1",
        system: "github",
        mount: "github",
        packageName: "jive-connector-github",
        account: { id: "1", name: "alex" },
        expiresAt: 1000,
        maybeAttachedOrganizationId: Option.none(),
      },
      {
        id: "p2",
        system: "github",
        mount: "github",
        packageName: "jive-connector-github",
        account: { id: "2", name: "used" },
        expiresAt: 1000,
        maybeAttachedOrganizationId: Option.some("org-1"),
      },
      {
        id: "p3",
        system: "gitlab",
        mount: "gitlab",
        packageName: "jive-connector-gitlab",
        account: { id: "3", name: "other" },
        expiresAt: 1000,
        maybeAttachedOrganizationId: Option.none(),
      },
    ];
    expect(unattachedPendingConnections(connections, "github").map(({ id }) => id)).toEqual(["p1"]);
  });

  test("extracts repository creation input and detects pre-0.74.0 missing function errors", () => {
    expect(repositoryInputOf(BASE_REPO)).toEqual({
      owner: "Acme-Org",
      name: "Platform_Infra",
      immutableId: "101",
      ownerImmutableId: "202",
    });
    expect(
      isMissingPendingGitHostFunction(
        new ConvexServerFault({
          server: "jive",
          kind: "functionNotFound",
          cause: new Error("Could not find public function for 'pendingGitHostConnections:options'"),
        }),
      ),
    ).toBe(true);
    expect(isMissingPendingGitHostFunction(new TypeError("Network request failed"))).toBe(false);
  });
});
