import { convexSiteUrl, convexUrl } from "@jive-sh/server-client";
import { expect, test } from "bun:test";
import { Effect, Option } from "effect";
import { deriveOrgSessionToken } from "../src/convex/orgSessionToken";
import { ABSENT } from "../src/testDoubles/absent";
import { inBrowser, openWebsiteInBrowser } from "./support/browser";
import { accountReaching, chooseGitHub, fixtureGitHubGroup, publicIndex, startGitHubSignIn } from "./support/connectorGroups";
import { setForeground } from "./support/foreground";
import { playServers, UNREACHABLE } from "./support/playServers";
import { serveWebsite } from "./support/website";

test("GitHub account approval and disconnect stay scoped to eligible owners", async () => {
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
        let role: "owner" | "member" = "owner";
        let connected = false;
        let polls = 0;
        let approved = false;
        let disconnected = 0;
        let issued = 0;
        let accountOffline = false;
        let pollOffline = false;
        let sessionEnded = false;
        const pollFailed = Promise.withResolvers<void>();
        const name = "fixture-org";
        const orgSessionToken = deriveOrgSessionToken("fixture-session", name);
        const expiresAt = Date.now() + 90_000;
        const waiting = (pollAfterMs: number) => ({
          status: "waiting",
          requestId: "private-device-request",
          step: { kind: "device-code", userCode: "TEST-CODE", verificationUrl: "https://github.com/login/device", expiresAt, pollAfterMs },
        });
        yield* inBrowser("serve only fixture responses", () =>
          playServers(page, {
            origin,
            answer: async ({ name: called, args }) => {
              let value: unknown;
              switch (called) {
                case "sessions:renew":
                  value = { username: "fixture-account", sessionExpiresAt: Date.now() + 60_000 };
                  break;
                case "accounts:me":
                  if (accountOffline) return UNREACHABLE;
                  if (sessionEnded) {
                    value = ABSENT;
                    break;
                  }
                  value = { username: "test-account", createdAt: 0, passkeys: [] };
                  break;
                case "accounts:preferences":
                  value = {};
                  break;
                case "organizations:list":
                  value = [{ name, codeRepositories: [], convexServer: { hosting: "managed", url: convexUrl } }];
                  break;
                case "organizations:accessToken":
                  value = { token: "fixture-org-access", expiresAt: Date.now() + 60_000 };
                  break;
                case "connectors:request":
                  value = { warning: "Can write repositories." };
                  break;
                case "connectors:groups":
                  value = fixtureGitHubGroup({ maybeConnected: Option.filter(accountReaching(), () => connected), owner: role === "owner" });
                  break;
                case "organizationMemberships:list":
                  value = { role, users: [{ username: "test-account", role, you: true }] };
                  break;
                case "packageIndex:list":
                  value = publicIndex(args.kind);
                  break;
                case "connectors:startSignIn":
                  expect(role).toBe("owner");
                  expect(args).toEqual({
                    mount: "github",
                    inputs: {},
                    requested: [{ provider: "git-host", resourceType: "repository" }],
                    sessionToken: orgSessionToken,
                  });
                  ++issued;
                  value = waiting(50);
                  break;
                case "connectors:pollSignIn":
                  expect(args).toEqual({ mount: "github", requestId: "private-device-request", sessionToken: orgSessionToken });
                  polls++;
                  if (pollOffline) {
                    pollOffline = false;
                    pollFailed.resolve();
                    return UNREACHABLE;
                  }
                  if (sessionEnded) {
                    value = { status: "refused", reason: "The session token opens no live session. Sign in again." };
                    break;
                  }
                  if (approved) connected = true;
                  value = approved ? { status: "completed", step: { kind: "done", connectionId: "fixture-connection" } } : waiting(900);
                  break;
                case "connectors:disconnect":
                  expect(role).toBe("owner");
                  expect(args).toEqual({ connectionId: "fixture-connection", sessionToken: orgSessionToken });
                  disconnected++;
                  connected = false;
                  value = { status: "disconnected" };
                  break;
                default:
                  return UNREACHABLE;
              }
              return value;
            },
          }),
        );
        yield* inBrowser("set the fixture session", () => page.addInitScript(() => sessionStorage.setItem("jive.session.token", "fixture-session")));
        const returnToPage = () =>
          inBrowser("return to the browser tab", async () => {
            await setForeground(page, false);
            await setForeground(page, true);
          });
        const connect = page.getByRole("button", { name: "Connect", exact: true });
        const addConnection = page.getByRole("button", { name: "+ Add connection", exact: true });
        const saveReconnect = page.getByRole("button", { name: "Save & reconnect", exact: true });
        const disconnect = page.getByRole("button", { name: "Disconnect GitHub", exact: true });
        yield* inBrowser("open the owner connector", () => page.goto(origin + "/organizations?name=" + name));
        {
          yield* inBrowser("open GitHub", () => chooseGitHub(page));
          yield* inBrowser("start GitHub sign-in", () => startGitHubSignIn(page));
          yield* inBrowser("show the GitHub code", () => page.getByText("TEST-CODE", { exact: true }).waitFor());
          expect(yield* inBrowser("keep the request ID off-screen", () => page.getByText("private-device-request", { exact: true }).count())).toBe(0);
          yield* inBrowser("copy the GitHub code", () => page.getByRole("button", { name: "Copy code", exact: true }).click());
          yield* inBrowser("show the copy state", () => page.getByText("Copied", { exact: true }).waitFor());
          expect(yield* inBrowser("read the clipboard", () => page.evaluate(() => navigator.clipboard.readText()))).toBe("TEST-CODE");
          yield* inBrowser("serve the GitHub device page locally", () =>
            page.context().route("https://github.com/login/device", (route) => route.fulfill({ body: "GitHub fixture" })),
          );
          yield* inBrowser("open GitHub", async () => {
            const opened = page.context().waitForEvent("page");
            await page.getByRole("button", { name: "Open GitHub", exact: true }).click();
            const popup = await opened;
            await popup.waitForURL("https://github.com/login/device");
            await popup.close();
          });
          yield* inBrowser("wait for a pending poll", async () => {
            const until = Date.now() + 5000;
            while (!polls && Date.now() < until) await Bun.sleep(20);
            expect(polls).toBeGreaterThan(0);
          });
          accountOffline = true;
          yield* returnToPage();
          const offline = page.getByText("Couldn’t verify your session. Couldn’t reach Jive’s server. Check your internet connection and try again.", {
            exact: true,
          });
          yield* inBrowser("show the foreground check's offline label and keep the code", async () => {
            await offline.waitFor();
            expect(await page.getByText("TEST-CODE", { exact: true }).isVisible()).toBe(true);
          });

          accountOffline = false;
          pollOffline = true;
          yield* returnToPage();
          yield* inBrowser("try polling immediately on return and retain the code after failure", async () => {
            await pollFailed.promise;
            await offline.waitFor({ state: "detached" });
            await page.getByText("TEST-CODE", { exact: true }).waitFor();
          });
          approved = true;
        }
        yield* inBrowser("show the connected account on the connector detail view", async () => {
          await addConnection.waitFor();
          await page.getByRole("button", { name: "fixture-account, Connected", exact: true }).click();
          await disconnect.waitFor();
        });
        expect(issued).toBe(1);
        role = "member";
        yield* inBrowser("open the connected row as a member", async () => {
          await page.reload();
          await page.getByText("fixture-account", { exact: true }).waitFor();
          await addConnection.waitFor({ state: "detached" });
        });
        expect(yield* inBrowser("no member controls on detail view", () => connect.or(addConnection).or(disconnect).count())).toBe(0);
        yield* inBrowser("open the account as a member", () => page.getByRole("button", { name: "fixture-account, Connected", exact: true }).click());
        expect(yield* inBrowser("no member controls on modify view", () => saveReconnect.or(disconnect).count())).toBe(0);
        role = "owner";
        yield* inBrowser("restore the owner", async () => {
          await page.reload();
          await addConnection.waitFor();
          await page.getByRole("button", { name: "fixture-account, Connected", exact: true }).click();
        });
        yield* inBrowser("open the disconnect confirmation", () => disconnect.click());
        yield* inBrowser("disconnect", () => page.getByRole("button", { name: "Confirm disconnect GitHub", exact: true }).click());
        yield* inBrowser("show the empty detail view", () => page.getByText("No accounts connected.", { exact: true }).waitFor());
        expect(disconnected).toBe(1);
        {
          approved = false;
          yield* inBrowser("start a new device request for the session-expiry check", async () => {
            await startGitHubSignIn(page);
          });
          yield* inBrowser("show the new code", () => page.getByText("TEST-CODE", { exact: true }).waitFor());
          sessionEnded = true;
          yield* returnToPage();
          yield* inBrowser("return to sign-in when foreground validation finds an ended session", async () => {
            await page.getByRole("button", { name: "Sign in", exact: true }).waitFor();
            await page.waitForFunction(() => window.inPage.stored("jive.session.token").length === 0);
            expect(await page.getByRole("tab").count()).toBe(0);
            expect(await page.getByText("TEST-CODE", { exact: true }).count()).toBe(0);
          });
        }
        expect(pageErrors).toEqual([]);
      }),
    ),
  );
}, 45_000);
