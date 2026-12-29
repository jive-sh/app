import { convexSiteUrl, convexUrl } from "@jive-sh/server-client";
import { expect, test } from "bun:test";
import { Effect } from "effect";
import { ABSENT } from "../src/testDoubles/absent";
import { inBrowser, openWebsiteInBrowser } from "./support/browser";
import { accountReaching, chooseGitHub, fixtureGitHubGroup, publicIndex } from "./support/connectorGroups";
import { setForeground } from "./support/foreground";
import { playServers, UNREACHABLE } from "./support/playServers";
import { serveWebsite } from "./support/website";

test("signing out discards the owner's organization list and its pending refresh", async () => {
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
        const ownerToken = "owner-fixture";
        const nonmemberToken = "nonmember-fixture";
        const organizationName = "private-owner-organization";
        const staleOrganization = "private-deferred-organization";
        const ownerRefresh = Promise.withResolvers<void>();
        const releaseOwner = Promise.withResolvers<void>();
        const nonmemberRead = Promise.withResolvers<void>();
        const releaseNonmember = Promise.withResolvers<void>();
        let ownerReads = 0;
        try {
          yield* inBrowser("route all requests to local fixtures", () =>
            playServers(page, {
              origin,
              answer: async ({ name: called, args }) => {
                const token = args.sessionToken;
                let value: unknown;
                switch (called) {
                  case "sessions:renew":
                    value = { username: "fixture-account", sessionExpiresAt: Date.now() + 60_000 };
                    break;
                  case "accounts:me":
                    value = { username: token === ownerToken ? "owner" : "nonmember", createdAt: 0, passkeys: [] };
                    break;
                  case "accounts:preferences":
                    value = {};
                    break;
                  case "linkedDevices:list":
                    value = { activeWithinMs: 300_000, devices: [] };
                    break;
                  case "organizations:list":
                    if (token === ownerToken) {
                      ownerReads += 1;
                      if (ownerReads > 1) {
                        ownerRefresh.resolve();
                        await releaseOwner.promise;
                      }
                      value = [
                        {
                          name: ownerReads === 1 ? organizationName : staleOrganization,
                          convexServer: { hosting: "managed", url: convexUrl },
                          codeRepositories: [{ owner: "private-owner", name: "private-repository" }],
                        },
                      ];
                    } else if (token === nonmemberToken) {
                      nonmemberRead.resolve();
                      await releaseNonmember.promise;
                      value = [];
                    } else {
                      return UNREACHABLE;
                    }
                    break;
                  case "organizations:accessToken":
                    if (token !== ownerToken) return UNREACHABLE;
                    value = { token: "fixture-org-access", expiresAt: Date.now() + 60_000 };
                    break;
                  case "packageIndex:list":
                    value = publicIndex(args.kind);
                    break;
                  case "connectors:groups":
                    value = fixtureGitHubGroup({ maybeConnected: accountReaching("private-owner/private-repository"), owner: false });
                    break;
                  case "sessions:signOut":
                    if (token !== ownerToken) return UNREACHABLE;
                    value = ABSENT;
                    break;
                  case "auth:signInOptions":
                    value = { options: { challenge: "Y2hhbGxlbmdl", rpId: "localhost" } };
                    break;
                  case "auth:signIn":
                    value = { sessionToken: nonmemberToken };
                    break;
                  default:
                    return UNREACHABLE;
                }
                return value;
              },
            }),
          );
          yield* inBrowser("start the owner's fixture session", () =>
            page.addInitScript((token) => {
              sessionStorage.setItem("jive.session.token", token);
            }, ownerToken),
          );
          yield* inBrowser("open the app", () => page.goto(origin));
          yield* inBrowser("make a local virtual passkey for the next sign-in", () =>
            page.evaluate(async () => {
              await navigator.credentials.create({
                publicKey: {
                  challenge: new Uint8Array([1, 2, 3]),
                  rp: { id: "localhost", name: "Fixture" },
                  user: { id: new Uint8Array([4, 5, 6]), name: "nonmember", displayName: "Nonmember" },
                  pubKeyCredParams: [{ type: "public-key", alg: -7 }],
                  authenticatorSelection: { residentKey: "required", userVerification: "required" },
                },
              });
            }),
          );
          const tab = (name: string) => page.getByRole("tab", { name, exact: true });
          yield* inBrowser("open the owner's Organizations", () => tab("Organizations").click());
          yield* inBrowser("open GitHub", () => chooseGitHub(page));
          yield* inBrowser("wait for the owner's private list and details", () =>
            page.getByText("private-owner/private-repository", { exact: true }).waitFor(),
          );
          yield* inBrowser("close and reopen Organizations and trigger a refresh", async () => {
            await tab("Account").click();
            await tab("Organizations").click();
            await setForeground(page, false);
            await setForeground(page, true);
          });
          yield* inBrowser("wait for the pending owner refresh", () => ownerRefresh.promise);
          yield* inBrowser("sign out while the owner's refresh is pending", async () => {
            await tab("Account").click();
            await page.getByRole("button", { name: "Log out", exact: true }).click();
            await page.getByRole("button", { name: "Sign in", exact: true }).waitFor();
          });
          yield* inBrowser("watch for private data on every DOM update", () =>
            page.evaluate(
              (privateNames) => {
                const leaks: Array<string> = [];
                const scan = () => {
                  const html = document.body.innerHTML;
                  for (const name of privateNames) if (html.includes(name)) leaks.push(name);
                };
                const observer = new MutationObserver(scan);
                observer.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["aria-label"] });
                Object.assign(window, { organizationSessionLeaks: leaks });
                scan();
              },
              [organizationName, staleOrganization, "private-repository"],
            ),
          );
          yield* inBrowser("sign in as a nonmember and open Organizations", async () => {
            await page.getByRole("button", { name: "Sign in", exact: true }).click();
            await tab("Organizations").click();
          });
          yield* inBrowser("wait for the nonmember's pending list", () => nonmemberRead.promise);
          const staleReply = yield* inBrowser("deliver the old owner's response", () => {
            const received = page.waitForResponse(async (response) => {
              if (response.request().method() !== "POST" || !response.url().endsWith("/api/query")) return false;
              return (await response.text()).includes(staleOrganization);
            });
            releaseOwner.resolve();
            return received;
          });
          expect(staleReply.ok()).toBe(true);
          releaseNonmember.resolve();
          yield* inBrowser("show the empty membership list as the new-organization form", () =>
            page.getByRole("group", { name: "New organization", exact: true }).waitFor(),
          );
          const privateDataSeen = () => inBrowser("read the private-data observer", () => page.evaluate(() => Reflect.get(window, "organizationSessionLeaks")));
          expect(yield* privateDataSeen()).toEqual([]);
          yield* inBrowser("open a former organization address in the same document", async () => {
            await page.evaluate((name) => {
              history.pushState({}, "", `/organizations?name=${encodeURIComponent(name)}&tab=billing`);
              window.dispatchEvent(new PopStateEvent("popstate"));
            }, organizationName);
            await page
              .getByText("Couldn’t open that organization. It wasn’t found in your organizations list. Choose another organization from the selector above.", {
                exact: true,
              })
              .waitFor();
          });
          expect(yield* privateDataSeen()).toEqual([]);
          expect(yield* inBrowser("ensure the former organization did not open detail tabs", () => tab("Billing").count())).toBe(0);
          expect(pageErrors).toEqual([]);
        } finally {
          releaseOwner.resolve();
          releaseNonmember.resolve();
        }
      }),
    ),
  );
}, 45_000);
