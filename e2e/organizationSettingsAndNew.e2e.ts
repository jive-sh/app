import { convexSiteUrl, convexUrl } from "@jive-sh/server-client";
import { expect, test } from "bun:test";
import { Effect, Option } from "effect";
import { ABSENT } from "../src/testDoubles/absent";
import { inBrowser, openWebsiteInBrowser } from "./support/browser";
import { playServers, UNREACHABLE } from "./support/playServers";
import { getAttribute } from "./support/read";
import { serveWebsite } from "./support/website";

const SSH_PUBLIC_KEY = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAILpL02tMiElRZxoVJGXM0cuw/iZybuLHh2fTo6k5a8Gf jive.sh";
const MOBILE_WIDTHS = [360, 390, 412] as const;

test.each(MOBILE_WIDTHS)(
  "Teams, Settings, pre-deployed state, repo-backed + New, and connector Needed for / Used by render cleanly at %i px",
  async (width) => {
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

          const orgName = "acme-studio";
          const createdName = "acme-org-starter-repo";
          let awaitingFirstDeploy = true;
          let createdOrgListed = false;
          const signInCalls: Array<unknown> = [];
          const pageCalls: Array<unknown> = [];
          const createCalls: Array<unknown> = [];
          let pollCount = 0;

          const starterRepository = {
            owner: "acme-org",
            name: "starter-repo",
            fullName: "acme-org/starter-repo",
            immutableId: "501",
            ownerImmutableId: "601",
            ownerType: "organization",
            visibility: "private",
            defaultBranch: "main",
            url: "https://github.com/acme-org/starter-repo",
            canPush: true,
          };
          const readonlyRepository = {
            ...starterRepository,
            name: "readonly-repo",
            fullName: "acme-org/readonly-repo",
            immutableId: "502",
            visibility: "public",
            url: "https://github.com/acme-org/readonly-repo",
            canPush: false,
          };

          const organizationsList = () => [
            {
              name: orgName,
              codeRepositories: [{ owner: "acme", name: "studio-org" }],
              deployingRepository: { owner: "acme", name: "studio-org" },
              convexServer: { hosting: "managed", url: convexUrl },
              awaitingFirstDeploy,
            },
            ...(createdOrgListed
              ? [
                  {
                    name: createdName,
                    codeRepositories: [{ owner: "acme-org", name: "starter-repo" }],
                    deployingRepository: { owner: "acme-org", name: "starter-repo" },
                    convexServer: { hosting: "selfHosted", url: "https://starter.example.com" },
                    awaitingFirstDeploy: true,
                  },
                ]
              : []),
          ];

          yield* inBrowser("configure fixture server and phone viewport", async () => {
            await page.setViewportSize({ width, height: 844 });
            await page.addInitScript(() => sessionStorage.setItem("jive.session.token", "teams-settings-e2e-token"));
            await playServers(page, {
              origin,
              answer: async ({ name: called, args }) => {
                switch (called) {
                  case "sessions:renew":
                    return { username: "alex", sessionExpiresAt: Date.now() + 3_600_000 };
                  case "accounts:me":
                    return { username: "alex", createdAt: 0, passkeys: [] };
                  case "accounts:preferences":
                    return { appearance: "dark", tabStyle: "flat" };
                  case "organizations:list":
                    return organizationsList();
                  case "organizationMemberships:list":
                    return {
                      role: "owner",
                      users: [
                        { accountId: "acct-1", username: "alex", role: "owner", you: true },
                        { accountId: "acct-2", username: "sam", role: "owner", you: false },
                      ],
                    };
                  case "teams:listMemberships":
                    return { teams: [], memberships: [], callerTeams: [], canManage: false };
                  case "keys:sshPublicKey":
                    return { publicKey: SSH_PUBLIC_KEY };
                  case "packageIndex:list":
                    return [];
                  case "connectors:request":
                    return { warning: "Can read and write repositories." };
                  case "connectors:groups":
                    return {
                      canConnect: true,
                      categories: [
                        {
                          kind: "git-host",
                          name: "Git host",
                          connectors: [
                            {
                              mount: "github",
                              system: "github",
                              name: "GitHub",
                              connectHosts: ["app"],
                              resourceTypes: ["repository", "site"],
                              connect: { inputs: [], steps: [{ kind: "device-code" }, { kind: "done" }] },
                              resourcePermissions: [
                                {
                                  provider: "git-host",
                                  resourceType: "repository",
                                  label: "Repositories",
                                  description: "Read and write repositories",
                                  permissions: ["read", "write"],
                                  neededFor: ["Organization repo", "Deploy workflow"],
                                },
                                {
                                  provider: "static-site-host",
                                  resourceType: "site",
                                  label: "Pages sites",
                                  description: "Publish static sites",
                                  permissions: ["deploy"],
                                  neededFor: [],
                                },
                              ],
                              connections: [
                                {
                                  connectionId: "github:1",
                                  accountName: "acme-bot",
                                  enabled: [{ provider: "git-host", resourceType: "repository" }],
                                  resources: ABSENT,
                                  usedBy: ["acme/studio-org", "Release workflow"],
                                  status: { _tag: "Connected" },
                                },
                              ],
                            },
                          ],
                        },
                      ],
                    };
                  case "pendingGitHostConnections:options":
                    return [
                      {
                        system: "github",
                        name: "GitHub",
                        packageName: "jive-connector-github",
                        mount: "github",
                        connect: { inputs: [], steps: [{ kind: "device-code" }, { kind: "done" }] },
                        resourcePermissions: [
                          {
                            provider: "git-host",
                            resourceType: "organization",
                            label: "Organizations",
                            description: "Read organizations",
                            permissions: ["read"],
                            permissionCapabilities: { read: ["See the organizations the account belongs to"] },
                            neededFor: [],
                          },
                          {
                            provider: "git-host",
                            resourceType: "repository",
                            label: "Repositories",
                            description: "Read and write repositories",
                            permissions: ["read", "write"],
                            permissionCapabilities: { read: ["Clone repositories"], write: ["Push branches"] },
                            neededFor: ["Organization repository"],
                          },
                        ],
                      },
                    ];
                  case "pendingGitHostConnections:request":
                    return { warning: "Can read and write every repository the account can push to; can manage their webhooks." };
                  case "pendingGitHostConnections:list":
                    return [];
                  case "pendingGitHostConnections:startSignIn":
                    signInCalls.push(args);
                    return {
                      status: "waiting",
                      requestId: "pending-req-1",
                      step: {
                        kind: "device-code",
                        userCode: "ORG1-2345",
                        verificationUrl: "https://github.com/login/device",
                        expiresAt: Date.now() + 600_000,
                        pollAfterMs: 30,
                      },
                    };
                  case "pendingGitHostConnections:pollSignIn":
                    pollCount++;
                    return pollCount >= 2
                      ? { status: "completed", step: { kind: "done", connectionId: "pending-conn-9" } }
                      : {
                          status: "waiting",
                          requestId: "pending-req-1",
                          step: {
                            kind: "device-code",
                            userCode: "ORG1-2345",
                            verificationUrl: "https://github.com/login/device",
                            expiresAt: Date.now() + 600_000,
                            pollAfterMs: 30,
                          },
                        };
                  case "pendingGitHostConnections:listRepositoriesPage":
                    pageCalls.push(args);
                    return {
                      status: "ok",
                      account: { id: "77", name: "alex-github" },
                      ...(args["cursor"] === "page-2"
                        ? { repositories: [starterRepository, readonlyRepository] }
                        : { repositories: [readonlyRepository], nextCursor: "page-2" }),
                    };
                  case "billing:mine":
                    return { required: false, managed: { status: "comingSoon" } };
                  case "organizations:create":
                    createCalls.push(args);
                    createdOrgListed = true;
                    return {
                      name: createdName,
                      convexServer: { hosting: "selfHosted", url: "https://starter.example.com" },
                      repository: { owner: "acme-org", name: "starter-repo" },
                      awaitingFirstDeploy: true,
                      starterCommitSha: "deadbeef",
                    };
                  default:
                    return UNREACHABLE;
                }
              },
            });
          });

          const expectNoOverflow = async (label: string) => {
            const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
            expect(overflow, `${label} overflowed horizontally at ${width}px`).toBe(false);
          };

          yield* inBrowser("verify awaitingFirstDeploy shows ONLY Settings with deployment banner", async () => {
            await page.goto(`${origin}/organizations?name=${orgName}`);
            await page.getByText("Awaiting deployment from acme/studio-org", { exact: true }).waitFor();
            await page.getByRole("link", { name: "Open GitHub Actions", exact: true }).waitFor();
            expect(await page.getByRole("tab", { name: "Connectors", exact: true }).count()).toBe(0);
            expect(await page.getByRole("tab", { name: "Workflows", exact: true }).count()).toBe(0);
            expect(await page.getByRole("tab", { name: "Billing", exact: true }).count()).toBe(0);
            expect(await page.getByRole("tab", { name: "Teams", exact: true }).count()).toBe(0);
            await expectNoOverflow("awaitingFirstDeploy Settings");
          });

          yield* inBrowser("verify deployed org shows all 5 tabs, Settings SSH key copy, and ?tab=users alias to Teams", async () => {
            awaitingFirstDeploy = false;
            await page.goto(`${origin}/organizations?name=${orgName}&tab=settings`);
            await page.getByRole("tab", { name: "Connectors", exact: true }).waitFor();
            const tabs = await page
              .getByRole("tablist", { name: `Organization ${orgName}`, exact: true })
              .getByRole("tab")
              .allTextContents();
            expect(tabs).toEqual(["Connectors", "Workflows", "Billing", "Teams", "Settings"]);
            await page.getByText("acme/studio-org", { exact: true }).waitFor();
            await page.getByText("Convex Hosting", { exact: true }).waitFor();
            await page.getByText(SSH_PUBLIC_KEY, { exact: true }).waitFor();
            expect(await page.getByText("Not bound", { exact: false }).count()).toBe(0);
            expect(await page.getByText("Bind repository", { exact: false }).count()).toBe(0);
            await page.getByRole("button", { name: "Copy SSH key", exact: true }).click();
            await page.getByText("Copied", { exact: true }).waitFor();
            expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(SSH_PUBLIC_KEY);
            await expectNoOverflow("Settings tab");

            // Legacy ?tab=users opens Teams tab
            await page.goto(`${origin}/organizations?name=${orgName}&tab=users`);
            expect(await getAttribute(page.getByRole("tab", { name: "Teams", exact: true }), "aria-selected")).toEqual(Option.some("true"));
            await expectNoOverflow("Teams tab");
          });

          yield* inBrowser("verify connector deep link, address bar updates, Needed for auto-precheck, and Used by", async () => {
            await page.goto(`${origin}/organizations?name=${orgName}&connector=github`);
            await page.getByRole("link", { name: "acme/studio-org", exact: true }).waitFor();
            await page.getByText("Release workflow", { exact: true }).waitFor();
            await expectNoOverflow("Connector Detail Used by");

            await page.getByRole("link", { name: "Back to Connectors", exact: true }).click();
            await page.waitForURL(`${origin}/organizations?name=${orgName}`);
            await page.getByRole("button", { name: "Open GitHub", exact: true }).click();
            await page.waitForURL(`${origin}/organizations?name=${orgName}&connector=github`);
            await page.getByRole("link", { name: "acme/studio-org", exact: true }).waitFor();
            await page.getByText("Release workflow", { exact: true }).waitFor();

            await page.getByRole("button", { name: "+ Add connection", exact: true }).click();
            await page.getByRole("link", { name: "Back to GitHub", exact: true }).waitFor();
            expect(await page.getByRole("link", { name: "Back to Connectors", exact: true }).count()).toBe(0);
            await page.getByText("Needed by", { exact: true }).waitFor();
            await page.getByText("Organization repo", { exact: true }).waitFor();
            await page.getByText("Deploy workflow", { exact: true }).waitFor();
            expect(await getAttribute(page.getByRole("checkbox", { name: "Repositories", exact: true }), "aria-checked")).toEqual(Option.some("true"));
            expect(await getAttribute(page.getByRole("checkbox", { name: "Pages sites", exact: true }), "aria-checked")).toEqual(Option.some("false"));
            await expectNoOverflow("Connector New Needed by");

            await page.getByRole("button", { name: "Cancel", exact: true }).click();
            await page.getByRole("button", { name: "acme-bot, Connected", exact: true }).click();
            await page.getByRole("link", { name: "Back to GitHub", exact: true }).waitFor();
            expect(await page.getByRole("link", { name: "Back to Connectors", exact: true }).count()).toBe(0);
            await page.getByRole("link", { name: "acme/studio-org", exact: true }).waitFor();
            await page.getByText("Release workflow", { exact: true }).waitFor();
            expect(await page.getByRole("checkbox").count()).toBe(0);
            await expectNoOverflow("Connector account Used by");
            await page.getByRole("button", { name: "Edit", exact: true }).click();
            await page.getByRole("link", { name: "Back to GitHub", exact: true }).waitFor();
            await page.getByRole("link", { name: "Back to acme-bot", exact: true }).waitFor();
            expect(await page.getByRole("link", { name: "Back to Connectors", exact: true }).count()).toBe(0);
            await page.getByText("Needed by", { exact: true }).waitFor();
            await page.getByText("Organization repo", { exact: true }).waitFor();
            await page.getByText("Enabled", { exact: true }).waitFor();
            expect(await page.getByText("Used by", { exact: true }).count()).toBe(0);
            expect(await getAttribute(page.getByRole("checkbox", { name: "Repositories", exact: true }), "aria-checked")).toEqual(Option.some("true"));
            await expectNoOverflow("Connector Edit Needed by");
          });

          yield* inBrowser("verify repo-backed + New organization creation with Convex Hosting", async () => {
            await page.goto(`${origin}/organizations/new`);
            const connect = page.getByRole("button", { name: "Connect GitHub", exact: true });
            await connect.click();
            await page.getByText("GitHub will grant", { exact: true }).waitFor();
            await page.getByText("Can read and write every repository the account can push to;", { exact: true }).waitFor();
            await page.getByText("can manage their webhooks.", { exact: true }).waitFor();
            const repositories = page.getByRole("checkbox", { name: "Repositories", exact: true });
            expect(await repositories.isChecked()).toBe(true);
            expect(await page.getByRole("checkbox", { name: "Organizations", exact: true }).isChecked()).toBe(false);
            await repositories.getByText("Needed by", { exact: true }).waitFor();
            await repositories.getByText("Organization repository", { exact: true }).waitFor();
            await expectNoOverflow("New org permissions");
            await repositories.click();
            await page.getByText("⚠ Creating an organization needs Repositories. Check them to continue.", { exact: true }).waitFor();
            expect(await connect.isDisabled()).toBe(true);
            await expectNoOverflow("New org needed permission unchecked");
            await repositories.click();
            expect(signInCalls).toEqual([]);
            await connect.click();
            await page.getByText("2. Select a repository", { exact: true }).waitFor();
            expect(signInCalls).toEqual([
              { sessionToken: "teams-settings-e2e-token", system: "github", requested: [{ provider: "git-host", resourceType: "repository" }] },
            ]);
            await page.getByText("You can’t push to any of the repositories loaded so far. Load more to keep looking.", { exact: true }).waitFor();
            await expectNoOverflow("New org step 2 with more to load");
            const loadMore = page.getByRole("button", { name: "Load more repositories", exact: true });
            await loadMore.click();
            await page.getByText("acme-org/starter-repo", { exact: true }).waitFor();
            expect(await loadMore.count()).toBe(0);
            expect(await page.getByText("acme-org/readonly-repo", { exact: true }).count()).toBe(0);
            const asked = { sessionToken: "teams-settings-e2e-token", pendingConnectionId: "pending-conn-9" };
            expect(pageCalls).toEqual([asked, { ...asked, cursor: "page-2" }]);
            await expectNoOverflow("New org step 2");

            await page.getByRole("button", { name: "acme-org/starter-repo, private", exact: true }).click();
            await page.getByText("Convex Hosting", { exact: true }).waitFor();
            expect(await page.getByLabel("Name", { exact: true }).inputValue()).toBe(createdName);
            await page.getByRole("radio", { name: "Self-hosted", exact: true }).click();
            await page.getByLabel("Server address", { exact: true }).fill("https://starter.example.com");
            await page.getByLabel("Admin key", { exact: true }).fill("e2e-secret-admin-key");
            await expectNoOverflow("New org step 3");

            await page.getByRole("button", { name: "Create", exact: true }).click();
            await page.getByText("Awaiting deployment from acme-org/starter-repo", { exact: true }).waitFor();
            expect(createCalls).toEqual([
              {
                sessionToken: "teams-settings-e2e-token",
                name: createdName,
                convexServer: { hosting: "selfHosted", url: "https://starter.example.com", adminKey: "e2e-secret-admin-key" },
                repository: { owner: "acme-org", name: "starter-repo", immutableId: "501", ownerImmutableId: "601" },
                pendingConnectionId: "pending-conn-9",
              },
            ]);
            await expectNoOverflow("New org awaiting deploy Settings");
          });

          expect(pageErrors).toEqual([]);
        }),
      ),
    );
  },
  60_000,
);
