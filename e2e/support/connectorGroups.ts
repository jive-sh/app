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
  const prefix = kind === "abstraction" ? "jive-abstract-" : "jive-connector-";
  return names.filter((name) => name.startsWith(prefix)).map((name) => ({ name, kind, firstSeenAt: 0, npmUrl: "https://www.npmjs.com/package/" + name }));
}

export async function chooseGitHub(page: Page): Promise<void> {
  await page.getByRole("tablist", { name: "Connector category", exact: true }).getByRole("tab").click();
  await page.getByRole("list", { name: "Connector categories", exact: true }).getByRole("button", { name: "+ Add connector", exact: true }).click();
  await page.getByRole("button", { name: "Kind", exact: true }).click();
  await page.getByRole("list", { name: "Kind options", exact: true }).getByRole("button", { name: "Git host", exact: true }).click();
}
