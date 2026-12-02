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
        system: "github", name: "GitHub", connectHosts: ["app"], resourceTypes: ["repository"],
        connections: connected ? [{
          connectionId: "fixture-connection", accountName: account,
          resources: repositories.map((name) => ({ type: "repository", id: "repo:" + name, name })),
        }] : [],
      }],
    }],
  };
}

export async function chooseGitHub(page: Page): Promise<void> {
  const category = page.getByRole("tablist", { name: "Connector category", exact: true }).getByRole("tab");
  await category.waitFor();
  if (await category.getAttribute("aria-label") !== "Git host") {
    await category.click();
    const categories = page.getByRole("list", { name: "Connector categories", exact: true });
    await categories.waitFor();
    const git = categories.getByRole("button", { name: "Git host", exact: true });
    if (await git.count() === 0) await categories.getByRole("button", { name: "+ New", exact: true }).click();
    await git.click();
  }
  const connector = page.getByRole("tablist", { name: "Connector", exact: true }).getByRole("tab");
  await connector.waitFor();
  if (await connector.getAttribute("aria-label") === "GitHub") return;
  await connector.click();
  const connectors = page.getByRole("list", { name: "Connectors", exact: true });
  await connectors.waitFor();
  const github = connectors.getByRole("button", { name: "GitHub", exact: true });
  if (await github.count() === 0) await connectors.getByRole("button", { name: "+ New", exact: true }).click();
  await github.click();
}
