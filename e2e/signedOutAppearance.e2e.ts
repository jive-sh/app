import { convexSiteUrl, convexUrl, type api } from "@jive-sh/server-client";
import { expect, test } from "bun:test";
import { Effect, Option } from "effect";
import { mkdirSync } from "node:fs";
import type { FunctionReturnType } from "../src/convex/functions";
import { inBrowser, openWebsiteInBrowser } from "./support/browser";
import { serveWebsite } from "./support/website";
import { getAttribute } from "./support/read";
import { playServers, UNREACHABLE } from "./support/playServers";

type Preferences = FunctionReturnType<typeof api.accounts.preferences>;

const routes = [
  { path: "/", label: "Sign in" },
  { path: "/login", label: "Sign in" },
  { path: "/login?request=fixture&approval=fixture-secret", label: "Approve" },
  { path: "/add-phone?request=fixture&claim=fixture", label: "Phones only" },
  { path: "/preferences", label: "Sign in" },
  { path: "/organizations", label: "Sign in" },
];

test("every signed-out route uses the system palette and leaves preferences inside the account", async () => {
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
        let preferences: Preferences = {};
        mkdirSync(".e2e/layout", { recursive: true });
        yield* inBrowser("serve only fixture responses", async () => {
          await playServers(page, {
            origin,
            answer: ({ name: called, args }) => {
              switch (called) {
                case "signInRequests:describe":
                  return { status: "pending", expiresAt: Date.now() + 60_000, callers: [] };
                case "sessions:renew":
                  return { username: "fixture-account", sessionExpiresAt: Date.now() + 60_000 };
                case "accounts:me":
                  return { username: "fixture-account", createdAt: 0, passkeys: [] };
                case "accounts:preferences":
                  return preferences;
                case "accounts:setPreferences": {
                  const { sessionToken: _, ...changes } = args;
                  preferences = { ...preferences, ...changes };
                  return preferences;
                }
                default:
                  return UNREACHABLE;
              }
            },
          });
          await page.route(origin + "/install-links.json", (route) => route.fulfill({ json: { android: { url: "https://expo.dev/example" } } }));
        });
        yield* inBrowser("follow the approval header home by logo, name and keyboard", async () => {
          const home = page.getByRole("banner").getByRole("link", { name: "Jive home", exact: true });
          for (const input of ["logo", "name", "keyboard"]) {
            await page.goto(origin + "/login?request=fixture&approval=fixture-secret");
            await page.getByRole("button", { name: "Approve", exact: true }).waitFor();
            expect(await getAttribute(home, "href")).toEqual(Option.some("/"));
            if (input === "logo") await home.locator("svg").click();
            else if (input === "name") await home.getByText("Jive", { exact: true }).click();
            else {
              await page.keyboard.press("Tab");
              expect(await home.evaluate((link) => link.matches(":focus"))).toBe(true);
              await page.keyboard.press("Enter");
            }
            await page.waitForURL(origin + "/");
            await page.getByText("The Jive app", { exact: true }).waitFor();
          }
        });
        const background = () => page.getByLabel("Version", { exact: true }).evaluate((element) => window.inPage.backgroundOf(element));

        for (const width of [360, 412])
          for (const scheme of ["light", "dark"] as const) {
            yield* inBrowser(`inspect signed out at ${width} in ${scheme}`, async () => {
              await page.setViewportSize({ width, height: width === 360 ? 640 : 915 });
              await page.emulateMedia({ colorScheme: scheme });
              await page.goto(origin);
              const saved = scheme === "light" ? "dark" : "light";
              preferences = {};
              await page.evaluate((opposite) => {
                sessionStorage.removeItem("jive.session.token");
                localStorage.setItem("jive.appearance", opposite);
                localStorage.setItem("jive.theme", "terminal");
                localStorage.setItem("jive.tabStyle", "boxed");
              }, saved);
              for (const { path, label } of routes) {
                await page.goto(origin + path);
                await page.getByText(label, { exact: true }).waitFor();
                expect(await page.getByRole("radiogroup").count()).toBe(0);
                expect(await page.getByRole("tab").count()).toBe(0);
                expect(await background()).toBe(scheme === "light" ? "rgb(255, 255, 255)" : "rgb(18, 18, 18)");
                if (path === "/") {
                  await page.getByText("The Jive app", { exact: true }).waitFor();
                  await page.screenshot({ path: `.e2e/layout/signed-out-${width}-${scheme}.png` });
                }
              }
              await page.evaluate(() => sessionStorage.setItem("jive.session.token", "appearance-fixture"));
              await page.goto(origin + "/preferences");
              await page.getByRole("radio", { name: saved === "dark" ? "Dark" : "Light", checked: true }).waitFor();
              await page.screenshot({ path: `.e2e/layout/preferences-${width}-${scheme}.png` });
            });
          }
        expect(pageErrors).toEqual([]);
      }),
    ),
  );
}, 45_000);
