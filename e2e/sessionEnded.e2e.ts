import { convexSiteUrl, convexUrl } from "@jive-sh/server-client";
import { expect, test } from "bun:test";
import { Effect, Option } from "effect";
import { mkdirSync } from "node:fs";
import { ABSENT } from "../src/testDoubles/absent";
import { inBrowser, openWebsiteInBrowser } from "./support/browser";
import { chooseGitHub, fixtureGitHubGroup, publicIndex, startGitHubSignIn } from "./support/connectorGroups";
import { setForeground } from "./support/foreground";
import { playServers, refuse, UNREACHABLE } from "./support/playServers";
import { serveWebsite } from "./support/website";
import { getStored } from "./support/read";

const DEAD_SESSION = "The session token opens no live session. Sign in again.";
const organization = "private-organization";
const paths = [
  { name: "linked devices", path: "/", shown: "Sessions" },
  { name: "keychain", path: "/keychain", shown: "Keychain" },
  { name: "preferences", path: "/preferences", shown: "Preferences" },
  { name: "profile", path: "/profile", shown: "Git username" },
  { name: "connectors", path: `/organizations?name=${organization}`, shown: "Connectors" },
  { name: "workflows", path: `/organizations?name=${organization}&tab=workflows`, shown: "Workflows" },
  { name: "billing", path: `/organizations?name=${organization}&tab=billing`, shown: "Billing" },
  { name: "teams", path: `/organizations?name=${organization}&tab=teams`, shown: "Teams" },
  { name: "settings", path: `/organizations?name=${organization}&tab=settings`, shown: "Settings" },
  { name: "form", path: "/organizations/new", shown: "Connect GitHub" },
  { name: "approval", path: "/login?request=fixture-request", shown: "Refuse" },
  { name: "background", path: "/keychain", shown: "Keychain" },
  { name: "request", path: "/login?request=fixture-request", shown: "Refuse" },
  { name: "connector", path: `/organizations?name=${organization}`, shown: "Connectors" },
  { name: "navigate", path: "/preferences", shown: "Preferences" },
  { name: "offline form", path: "/organizations/new", shown: "Name" },
  { name: "offline approval", path: "/login?request=fixture-request", shown: "Refuse" },
  { name: "no organizations", path: "/organizations", shown: "Connect GitHub" },
  { name: "signed out", path: "/", shown: "Sign in" },
] as const;

test.each(paths)(
  "$name: the session controls whether its screen is shown",
  async ({ name, path, shown }) => {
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
          mkdirSync(".e2e/layout", { recursive: true });
          let expired = false;
          let offline = false;
          let accountReads = 0;
          const validating = Promise.withResolvers<void>();
          const validation = Promise.withResolvers<void>();
          const returnToPage = () =>
            inBrowser("return to the foreground", async () => {
              await setForeground(page, false);
              await setForeground(page, true);
            });

          yield* inBrowser("use a phone viewport and the fixture server", async () => {
            await page.setViewportSize({ width: 360, height: 640 });
            await playServers(page, {
              origin,
              answer: async ({ name: called, args, subscription }) => {
                let value: unknown;
                switch (called) {
                  case "sessions:renew":
                    value = { username: "fixture-account", sessionExpiresAt: Date.now() + 60_000 };
                    break;
                  case "accounts:me":
                    // Count one-time foreground validation, not subscriptions simulated by the route fixture.
                    if (!subscription) ++accountReads;
                    if (offline) return UNREACHABLE;
                    if (expired) {
                      validating.resolve();
                      await validation.promise;
                    }
                    value = expired ? ABSENT : { username: "private-account", createdAt: 0, passkeys: [] };
                    break;
                  case "accounts:gitIdentity":
                    value = { gitUsername: "private-git-author", gitEmail: "private@example.com" };
                    break;
                  case "accounts:preferences":
                    value = {};
                    break;
                  case "linkedDevices:list":
                    value = {
                      activeWithinMs: 300_000,
                      devices: [
                        {
                          deviceId: "fixture-device",
                          name: "Fixture browser",
                          kind: "browser",
                          thisDevice: true,
                          activeNow: true,
                          signedIn: true,
                          sessionAdmin: true,
                        },
                      ],
                    };
                    break;
                  case "keychain:list":
                    if (name === "navigate" && expired) {
                      validating.resolve();
                      await validation.promise;
                      return refuse(DEAD_SESSION);
                    }
                    value = { passkeys: [] };
                    break;
                  case "organizations:list":
                    value =
                      name === "no organizations"
                        ? []
                        : [
                            {
                              name: organization,
                              codeRepositories: [],
                              ...(name === "connector" ? { convexServer: { hosting: "managed", url: convexUrl } } : {}),
                            },
                          ];
                    break;
                  case "organizations:accessToken":
                    value = { token: "fixture-org-access", expiresAt: Date.now() + 60_000 };
                    break;
                  case "connectors:request":
                    value = { warning: "Can write repositories." };
                    break;
                  case "connectors:groups":
                    value = fixtureGitHubGroup({ maybeConnected: Option.none(), owner: true });
                    break;
                  case "packageIndex:list":
                    value = publicIndex(args.kind);
                    break;
                  case "connectors:startSignIn":
                    value = { status: "refused", reason: DEAD_SESSION };
                    break;
                  case "billing:organization":
                  case "organizations:billingSnapshot":
                    value = { hosting: "none" };
                    break;
                  case "organizationMemberships:list":
                    value = { role: "owner", users: [{ username: "private-account", role: "owner", you: true }] };
                    break;
                  case "keys:sshPublicKey":
                    value = ABSENT;
                    break;
                  case "pendingGitHostConnections:options":
                    value = [
                      {
                        system: "github",
                        name: "GitHub",
                        packageName: "jive-connector-github",
                        mount: "github",
                        connect: { inputs: [], steps: [{ kind: "device-code" }, { kind: "done" }] },
                        resourcePermissions: [{ provider: "git-host", resourceType: "repository", label: "Repositories", description: "Git repositories" }],
                      },
                    ];
                    break;
                  case "pendingGitHostConnections:list":
                    value =
                      name === "offline form"
                        ? [
                            {
                              id: "pending-fixture",
                              system: "github",
                              mount: "github",
                              packageName: "jive-connector-github",
                              account: { id: "1", name: "private-git" },
                              expiresAt: Date.now() + 600_000,
                            },
                          ]
                        : [];
                    break;
                  case "pendingGitHostConnections:listRepositories":
                    value = {
                      status: "ok",
                      account: { id: "1", name: "private-git" },
                      repositories: [
                        {
                          owner: "private-git",
                          name: "org-starter",
                          fullName: "private-git/org-starter",
                          immutableId: "901",
                          ownerImmutableId: "902",
                          ownerType: "user",
                          visibility: "private",
                          defaultBranch: "main",
                          url: "https://github.com/private-git/org-starter",
                          canPush: true,
                        },
                      ],
                    };
                    break;
                  case "signInRequests:describe":
                    value = {
                      status: "pending",
                      expiresAt: Date.now() + 60_000,
                      callers: [],
                      ...(name === "offline approval" ? { machine: { name: "Fixture laptop", keyName: "fixture-machine-key", trusted: false } } : {}),
                    };
                    break;
                  case "signInRequests:refuse":
                    return refuse(DEAD_SESSION);
                  default:
                    return UNREACHABLE;
                }
                return value;
              },
            });
            if (name !== "signed out") {
              // Set it once. An init script on every navigation would hide failure to forget a token.
              await page.goto(origin);
              await page.evaluate(() => sessionStorage.setItem("jive.session.token", "dead-session-fixture"));
            }
            await page.goto(origin + path);
          });

          try {
            if (name === "offline form") {
              yield* inBrowser("open step 3 of the new organization form", async () => {
                await page.getByRole("button", { name: "Continue with private-git", exact: true }).click();
                await page.getByRole("button", { name: "private-git/org-starter, private", exact: true }).click();
                await page.getByLabel("Name", { exact: true }).waitFor();
              });
            } else {
              yield* inBrowser("show its page", () => page.getByText(shown, { exact: true }).first().waitFor());
            }
            if (name === "signed out" || name === "no organizations") {
              yield* inBrowser("capture the page", () => page.screenshot({ path: `.e2e/layout/session-${name.replaceAll(" ", "-")}.png` }));
              return;
            }
            if (shown === "Name") yield* inBrowser("type part of a new organization", () => page.getByLabel("Name", { exact: true }).fill("private-draft"));

            if (name === "offline form" || name === "offline approval") {
              const readsBefore = accountReads;
              const problem = page.getByText("Couldn’t verify your session. Couldn’t reach Jive’s server. Check your internet connection and try again.", {
                exact: true,
              });
              if (name === "offline approval") {
                yield* inBrowser("start editing the machine nickname", async () => {
                  await page.getByRole("checkbox", { name: "Trust this machine" }).click();
                  await page.getByLabel("Nickname", { exact: true }).fill("private-approval-draft");
                });
              }
              const stillOpen = () =>
                inBrowser("the page and its draft stay mounted", async () => {
                  if (shown === "Name") {
                    const name = page.getByLabel("Name", { exact: true });
                    await name.waitFor();
                    expect(await name.inputValue()).toBe("private-draft");
                  } else {
                    await page.getByRole("button", { name: "Refuse", exact: true }).waitFor();
                    expect(await page.getByLabel("Nickname", { exact: true }).inputValue()).toBe("private-approval-draft");
                  }
                  expect(await getStored(page, "jive.session.token")).toEqual(Option.some("dead-session-fixture"));
                });
              offline = true;
              yield* returnToPage();
              yield* inBrowser("see the offline label", () => problem.waitFor());
              yield* stillOpen();
              expect(accountReads).toBe(readsBefore + 1);
              offline = false;
              yield* returnToPage();
              yield* inBrowser("clear the offline label", () => problem.waitFor({ state: "detached" }));
              yield* stillOpen();
              expect(accountReads).toBe(readsBefore + 2);
            }

            if (name === "request") {
              yield* inBrowser("refuse after the server expires the session", () => page.getByRole("button", { name: "Refuse", exact: true }).click());
            } else if (name === "connector") {
              yield* inBrowser("choose the GitHub connector", () => chooseGitHub(page));
              yield* inBrowser("start GitHub sign-in after the session expires", async () => {
                await startGitHubSignIn(page);
                expired = true;
                validation.resolve();
              });
              yield* returnToPage();
            } else {
              // A page's own first reading can still be loading once its tab shows.
              yield* inBrowser("let the page finish loading", async () => {
                while ((await page.getByRole("progressbar").filter({ visible: true }).count()) > 0) await page.waitForTimeout(20);
              });
              expired = true;
              if (name === "navigate") {
                const readsBefore = accountReads;
                yield* inBrowser("open another account page", () => page.getByRole("tab", { name: "Keychain", exact: true }).click());
                yield* inBrowser("wait for the Keychain reply", () => validating.promise);
                yield* inBrowser("keep the account tabs visible while Keychain loads", () =>
                  page.getByRole("tab", { name: "Keychain", selected: true, exact: true }).waitFor(),
                );
                expect(accountReads).toBe(readsBefore);
              } else {
                yield* returnToPage();
                yield* inBrowser("wait for the next account answer to be pending", () => validating.promise);
                yield* inBrowser("keep the page on screen until the answer", async () => {
                  const content = shown === "Name" ? page.getByLabel("Name", { exact: true }) : page.getByText(shown, { exact: true }).first();
                  expect(await content.isVisible()).toBe(true);
                  expect(await page.getByRole("progressbar").filter({ visible: true }).count()).toBe(0);
                });
              }
              validation.resolve();
            }
            yield* inBrowser("show only sign-in", async () => {
              await page.getByRole("button", { name: "Sign in", exact: true }).waitFor();
              await page.waitForFunction(() => window.inPage.stored("jive.session.token").length === 0);
              expect(await page.getByRole("tab").count()).toBe(0);
              expect(await page.getByText("Signed out", { exact: true }).count()).toBe(0);
              expect(await page.locator("body").innerText()).not.toContain("private-");
              expect(await page.getByRole("heading", { name: "Approve Sign-In?", exact: true }).count()).toBe(0);
              await page.screenshot({ path: `.e2e/layout/session-ended-${name.replaceAll(" ", "-")}.png` });
            });
            expect(pageErrors).toEqual([]);
          } finally {
            validation.resolve();
          }
        }),
      ),
    );
  },
  30_000,
);
