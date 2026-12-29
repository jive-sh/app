import { describe, expect, test } from "bun:test";
import { Option } from "effect";
import { ConvexServerFault } from "./convex/errors";
import { formatRepositorySlug, githubActionsUrl, githubRepositoryUrl, isMissingSshKeyFunction, organizationRepositoryOf } from "./organizationSettings";

describe("organizationSettingsData", () => {
  test("prefers deployingRepository and falls back to the first codeRepository", () => {
    expect(
      organizationRepositoryOf({
        maybeDeployingRepository: Option.some({ owner: "jive-sh", name: "organization" }),
        codeRepositories: [{ owner: "jive-sh", name: "other" }],
      }),
    ).toEqual(Option.some({ owner: "jive-sh", name: "organization" }));

    expect(
      organizationRepositoryOf({
        maybeDeployingRepository: Option.none(),
        codeRepositories: [{ owner: "acme", name: "infra" }],
      }),
    ).toEqual(Option.some({ owner: "acme", name: "infra" }));

    expect(
      organizationRepositoryOf({
        maybeDeployingRepository: Option.none(),
        codeRepositories: [],
      }),
    ).toEqual(Option.none());
  });

  test("formats slugs and validates safe GitHub repository and actions links", () => {
    const repo = { owner: "jive-sh", name: "organization" };
    expect(formatRepositorySlug(repo)).toBe("jive-sh/organization");
    expect(githubRepositoryUrl(repo)).toEqual(Option.some("https://github.com/jive-sh/organization"));
    expect(githubActionsUrl(repo)).toEqual(Option.some("https://github.com/jive-sh/organization/actions"));

    expect(githubRepositoryUrl({ owner: "jive-sh", name: ".." })).toEqual(Option.none());
    expect(githubActionsUrl({ owner: "bad/owner", name: "repo" })).toEqual(Option.none());
  });

  test("detects older organization servers missing keys:sshPublicKey", () => {
    expect(
      isMissingSshKeyFunction(
        new ConvexServerFault({
          server: "org",
          kind: "functionNotFound",
          cause: new Error("Could not find public function for 'keys:sshPublicKey'"),
        }),
      ),
    ).toBe(true);
    expect(isMissingSshKeyFunction(new Error("Could not find public function for 'keys:sshPublicKey'"))).toBe(true);
    expect(isMissingSshKeyFunction(new TypeError("Network request failed"))).toBe(false);
  });
});
