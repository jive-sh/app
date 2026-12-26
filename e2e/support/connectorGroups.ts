import type { Page } from "playwright";

export function fixtureGitHubGroup({ connected, owner, account = "fixture-account", repositories = [] }: {
  readonly connected: boolean;
  readonly owner: boolean;
  readonly account?: string;
  readonly repositories?: ReadonlyArray<string>;
}) {
  return {
    canConnect: owner,
    categories: [{
      kind: "git-host", name: "Git host", packageName: "jive-abstract-connector-git-host",
      connectors: [{
        mount: "github", system: "github", name: "GitHub", connectHosts: ["app"], resourceTypes: ["repository"],
        offers: [{ provider: "git-host", resourceType: "repository", label: "Repositories", description: "Git repositories", permissions: ["write"] }],
        connect: { inputs: [], steps: [{ kind: "device-code" }, { kind: "done" }] },
        connections: connected ? [{
          connectionId: "fixture-connection", accountName: account,
          enabled: [{ provider: "git-host", resourceType: "repository" }],
          resources: repositories.map((name) => ({ type: "repository", id: "repo:" + name, name })),
        }] : [],
      }],
    }],
  };
}

export function publicIndex(kind: unknown, names: ReadonlyArray<string> = ["jive-abstract-connector-git-host", "jive-connector-git-host-github"]) {
  const prefix = kind === "abstraction" ? "jive-abstract-"
    : kind === "resource-provider" ? "jive-resource-provider-"
    : "jive-connector-";
  return names.filter((name) => name.startsWith(prefix)).map((name) => ({ name, kind, firstSeenAt: 0, npmUrl: "https://www.npmjs.com/package/" + name }));
}

export async function chooseGitHub(page: Page): Promise<void> {
  await page.getByRole("button", { name: /^Open GitHub, (?:Not connected|Connected)$/ }).click();
}

export async function startGitHubSignIn(page: Page): Promise<void> {
  await page.getByRole("checkbox", { name: "Repositories", exact: true }).click();
  await page.getByRole("button", { name: "Sign in to GitHub", exact: true }).click();
}
