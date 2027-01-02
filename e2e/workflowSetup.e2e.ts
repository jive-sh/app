import { convexSiteUrl, convexUrl } from "@jive-sh/server-client";
import { expect, test } from "bun:test";
import { Effect, Option } from "effect";
import { mkdirSync } from "node:fs";
import type { InstalledWorkflowAnswer } from "../src/organizationWorkflowView";
import { ORGANIZATION_DEPENDENCY_ADD_ENABLED } from "../src/organizationDependencyAdd";
import { ABSENT } from "../src/testDoubles/absent";
import { inBrowser, openWebsiteInBrowser } from "./support/browser";
import { accountReaching, fixtureGitHubGroup, publicIndex } from "./support/connectorGroups";
import { playServers, UNREACHABLE } from "./support/playServers";
import { serveWebsite } from "./support/website";

const name = "fixture-organization";
const packageName = "jive-agentic-workflow-example";
/** The published connectors that aren't installed, with what npm says each depends on. The second has the retired layout, a package for one kind and system. */
const onNpm = [
  { connector: "jive-connector-gitea", dependency: "jive-resource-provider-git-host" },
  { connector: "jive-connector-git-host-github", dependency: "jive-abstract-connector-git-host" },
] as const;
const indexed = ["jive-resource-provider-git-host", "jive-connector-github", ...onNpm.map(({ connector }) => connector)];
/** The organization's own server's `workflowView:list`: the installed workflows and their counts. */
const budgets = { agents: { inUse: 0, limit: 3 }, cpu: { inUse: 0, limit: 0 } };
const installed = [
  {
    name: "Skill refinement",
    usesAgents: true,
    usesCode: false,
    registered: { version: "v1", queued: 1, inSteps: 2, ends: [{ end: "Installed", tasks: 8 }], budgets },
  },
  {
    name: "Another workflow",
    usesAgents: true,
    usesCode: false,
    registered: { version: "v1", queued: 3, inSteps: 5, ends: [{ end: "Rejected", tasks: 12 }], budgets },
  },
] satisfies readonly InstalledWorkflowAnswer[];
const views = [
  { width: 360, scheme: "dark", style: "flat" },
  { width: 412, scheme: "light", style: "boxed" },
] as const;

test.each(views)(
  "workflow picker on a $width px phone",
  async ({ width, scheme, style }) => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const { origin } = yield* serveWebsite();
          const { page, pageErrors } = yield* openWebsiteInBrowser({
            origin,
            productionServerUrl: convexUrl,
            localServerUrl: origin,
            productionSiteUrl: convexSiteUrl,
            localSiteUrl: origin,
          });
          const deadline = Date.now() + 90_000;
          let connected = false;
          const npmReads: Array<string> = [];
          /** What each sign-in asked for. */
          const requested: Array<unknown> = [];
          /** What a resource of the example workflow is bound to once GitHub is connected. */
          const bindingTo = (repository: string) =>
            connected ? { connectionId: "fixture-connection", resourceId: "repo:" + repository, resourceName: repository } : ABSENT;
          const folder = ".e2e/layout";
          mkdirSync(folder, { recursive: true });
          const shot = async (frame: string) => {
            expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
            await page.screenshot({ path: folder + "/workflow-setup-" + width + "-" + frame + ".png" });
          };
          yield* inBrowser("provide workflow and connector server replies", async () => {
            await page.setViewportSize({ width, height: width === 360 ? 640 : 915 });
            await page.emulateMedia({ colorScheme: scheme });
            await page.addInitScript(() => sessionStorage.setItem("jive.session.token", "workflow-setup-fixture"));
            await playServers(page, {
              origin,
              answer: async ({ name: called, args }) => {
                let value: unknown;
                switch (called) {
                  case "sessions:renew":
                    value = { username: "fixture-user", sessionExpiresAt: deadline };
                    break;
                  case "accounts:me":
                    value = { username: "fixture-user", createdAt: 0, passkeys: [] };
                    break;
                  case "accounts:preferences":
                    value = { appearance: "system", tabStyle: style };
                    break;
                  // The organization's server is reached by address; the fixture answers it at Jive's.
                  case "organizations:list":
                    value = [{ name, codeRepositories: [], convexServer: { hosting: "managed", url: convexUrl } }];
                    break;
                  case "workflowView:list":
                    value = installed;
                    break;
                  case "workflows:requirements":
                    value =
                      connected && args["workflow"] === "Another workflow"
                        ? [
                            {
                              name: "source",
                              provider: "git-host",
                              type: "repository",
                              status: "bound",
                              binding: { connection: "fixture-connection", provider: "git-host", type: "repository", instance: "repo:org/primary" },
                            },
                          ]
                        : [];
                    break;
                  case "workflowView:workflow":
                    value = ABSENT;
                    break;
                  case "proposals:list":
                    value = [];
                    break;
                  case "workflowComments:list":
                    value = [];
                    break;
                  case "dependencies:installAvailability":
                    value = connected ? { available: true } : { available: false, reason: "Needs a git-host account that can write to org/primary" };
                    break;
                  case "organizations:workflowCatalog":
                    value = {
                      canManage: true,
                      packages: [
                        {
                          name: packageName,
                          npmUrl: "https://www.npmjs.com/package/" + packageName,
                          version: "1.0.0",
                          status: "ready",
                          workflows: [
                            {
                              name: "Example",
                              resources: [
                                {
                                  name: "source",
                                  provider: "git-host",
                                  type: "repository",
                                  connectorPresent: connected,
                                  binding: bindingTo("org/primary"),
                                },
                                {
                                  name: "site",
                                  provider: "git-host",
                                  type: "repository",
                                  connectorPresent: connected,
                                  binding: bindingTo("org/alternate"),
                                },
                              ],
                            },
                          ],
                        },
                      ],
                    };
                    break;
                  case "organizations:connectorGroups":
                  case "connectors:groups": {
                    const groups = fixtureGitHubGroup({
                      maybeConnected: Option.filter(accountReaching("org/primary", "org/alternate"), () => connected),
                      owner: true,
                    });
                    value = {
                      ...groups,
                      categories: groups.categories.map((group) => ({
                        ...group,
                        connectors: group.connectors.map((connector) => ({ ...connector, mount: "github" })),
                      })),
                    };
                    break;
                  }
                  case "packageIndex:list":
                    value =
                      args["kind"] === "workflow"
                        ? [{ name: packageName, kind: "workflow", firstSeenAt: 0, npmUrl: "https://www.npmjs.com/package/" + packageName }]
                        : publicIndex(args["kind"], indexed);
                    break;
                  case "connectors:request":
                    value = { warning: "Can read and write every repository of the account; can read its organizations." };
                    break;
                  case "connections:start":
                  case "connectors:startSignIn":
                    requested.push(args["requested"]);
                    value = {
                      status: "waiting",
                      requestId: "fixture-request",
                      step: {
                        kind: "device-code",
                        userCode: "DEMO-CODE",
                        verificationUrl: "https://github.com/login/device",
                        expiresAt: deadline,
                        pollAfterMs: 250,
                      },
                    };
                    break;
                  case "connections:poll":
                  case "connectors:pollSignIn":
                    connected = true;
                    value = { status: "completed", step: { kind: "done", connectionId: "fixture-connection" } };
                    break;
                  default:
                    return UNREACHABLE;
                }
                return value;
              },
            });
            for (const { connector, dependency } of onNpm) {
              await page.route(`https://registry.npmjs.org/${connector}/latest`, (route) => {
                npmReads.push(connector);
                return route.fulfill({
                  headers: { "access-control-allow-origin": origin },
                  json: { version: "1.0.0", dependencies: { [dependency]: "1.0.0" } },
                });
              });
            }
          });

          yield* inBrowser("select an installed workflow", async () => {
            const button = (name: string) => page.getByRole("button", { name, exact: true });
            const dropdown = page.getByRole("tablist", { name: "Organization workflow", exact: true }).getByRole("tab");
            const list = page.getByRole("list", { name: "Organization workflows", exact: true });
            await page.goto(origin + "/organizations?name=" + name + "&tab=workflows");
            await page
              .getByRole("listitem", { name: "Skill refinement" })
              .getByRole("button", { name: /^Open Skill refinement,/ })
              .click();
            await page.getByText("Installed 8", { exact: true }).waitFor();
            await page.getByText("No connectors", { exact: true }).waitFor();
            await shot("installed");
            await dropdown.click();
            expect(await list.getByRole("button").allTextContents()).toEqual([
              "All workflows",
              "Skill refinement",
              "Another workflow",
              ...(ORGANIZATION_DEPENDENCY_ADD_ENABLED ? ["+ Add workflow"] : []),
            ]);
            await shot("installed-list");
            await list.getByRole("button", { name: "Another workflow", exact: true }).click();
            await page.getByRole("group", { name: "Workflow Another workflow", exact: true }).waitFor();
            await page.getByRole("group", { name: "Workflow Another workflow", exact: true }).getByText("Rejected 12", { exact: true }).waitFor();
            if (!ORGANIZATION_DEPENDENCY_ADD_ENABLED) return;
            await dropdown.click();
            await list.getByRole("button", { name: "+ Add workflow", exact: true }).click();
            await button("Workflow").click();
            await shot("catalog");
            await page.getByRole("list", { name: "Workflow options" }).getByRole("button", { name: "Example", exact: true }).click();
            await page.getByText("Needs a git-host account that can write to org/primary", { exact: true }).waitFor();
            expect(await button("Add workflow").isDisabled()).toBe(true);
            const missing = page.getByRole("group", { name: "Git host", exact: true });
            await missing.getByText("No connector yet", { exact: true }).waitFor();
            expect(await missing.getByRole("button", { name: "Add git host connector", exact: true }).count()).toBe(1);
            expect(await missing.getByText("Source · Repository", { exact: true }).count()).toBe(1);
            expect(await missing.getByText("Site · Repository", { exact: true }).count()).toBe(1);
            await shot("missing-connector");
            await button("Add git host connector").click();
            await button("Back to Example").waitFor();
            expect(await button("Kind").innerText()).toContain("git-host");
            await shot("add-connector");
            await button("Connector").click();
            const offered = page.getByRole("list", { name: "Connector options", exact: true }).getByRole("button");
            await button("gitea").waitFor();
            expect(await offered.evaluateAll((rows) => rows.map((row) => window.inPage.attribute(row, "aria-label")))).toEqual(["gitea", "github"]);
            expect(npmReads.toSorted()).toEqual(["jive-connector-git-host-github", "jive-connector-gitea"]);
            await button("github").click();
            await button("Connect github").and(page.locator(":enabled")).waitFor();
            const repositories = page.getByRole("checkbox", { name: "Repositories", exact: true });
            expect(await repositories.isChecked()).toBe(true);
            await repositories.getByText("Needed by", { exact: true }).waitFor();
            await repositories.getByText("Example", { exact: true }).waitFor();
            await page.getByText("GitHub will grant", { exact: true }).waitFor();
            await page.getByText("Can read and write every repository of the account;", { exact: true }).waitFor();
            await shot("permissions");
            await repositories.click();
            await page.getByText("⚠ Repositories won’t work for Example, because they aren’t checked.", { exact: true }).waitFor();
            expect(await button("Connect github").isDisabled()).toBe(true);
            await shot("needed-permission-unchecked");
            await button("Back to Example").click();
            await page.getByText("Needs a git-host account that can write to org/primary", { exact: true }).waitFor();
            await button("Add git host connector").click();
            await button("Connect github").click();
            await button("Workflow").waitFor();
            expect(requested).toEqual([[{ provider: "git-host", resourceType: "repository" }]]);
            // The organization action and Jive catalog use separate fixture sockets. Refresh both after sign-in.
            await page.evaluate(() => window.dispatchEvent(new Event("focus")));
            const github = page.getByRole("group", { name: "GitHub", exact: true });
            await github.getByText("✓ GitHub", { exact: true }).waitFor();
            expect(await github.getByText("Git host", { exact: true }).count()).toBe(1);
            await github.getByText("org/alternate", { exact: true }).waitFor();
            expect(await page.getByRole("group", { name: "GitHub", exact: true }).count()).toBe(1);
            expect(await button("Workflow").innerText()).toContain("Example");
            await button("Add workflow").and(page.locator(":enabled")).waitFor();
            await shot("resources-ready");
            await dropdown.click();
            await list.getByRole("button", { name: "Another workflow", exact: true }).click();
            await page.getByText("GitHub · org/primary · unknown", { exact: true }).waitFor();
            await shot("installed-binding");
          });
          expect(pageErrors).toEqual([]);
        }),
      ),
    );
  },
  45_000,
);
