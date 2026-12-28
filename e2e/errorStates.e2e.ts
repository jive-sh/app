import { convexSiteUrl, convexUrl } from "@jive-sh/server-client";
import { expect, test } from "bun:test";
import { Effect } from "effect";
import { inBrowser, openWebsiteInBrowser } from "./support/browser";
import { setForeground } from "./support/foreground";
import { fail, playServers, UNREACHABLE } from "./support/playServers";
import { serveWebsite } from "./support/website";

const TOKEN_KEY = "jive.session.token";
const TOKEN_VALUE = "error-states-fixture-session";

const RAW_SERVER_ERROR = "[Request ID: 0a1b2c3d4e5f] Server Error";

test("a Convex Server Error explains what failed, why, and how to recover, never shows bare Failed, and preserves cached accounts:me across reload", async () => {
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
        let serverOutage = true;

        yield* inBrowser("wire Jive server fixture and launch with a stored session during a Server Error", async () => {
          await page.setViewportSize({ width: 412, height: 915 });
          await page.emulateMedia({ colorScheme: "dark" });
          await playServers(page, {
            origin,
            answer: ({ name }) => {
              if (serverOutage) return fail(RAW_SERVER_ERROR);
              switch (name) {
                case "sessions:renew":
                  return { username: "fixture-account", sessionExpiresAt: 4_000_000_000_000 };
                case "accounts:me":
                  return { username: "fixture-account", createdAt: 1, passkeys: [] };
                case "accounts:preferences":
                  return {};
                case "linkedDevices:list":
                  return { activeWithinMs: 300_000, devices: [] };
                default:
                  return UNREACHABLE;
              }
            },
          });
          await page.goto(origin);
          await page.getByRole("button", { name: "Sign in", exact: true }).waitFor();
          await page.evaluate(
            ({ key, value }) => {
              sessionStorage.setItem(key, value);
            },
            { key: TOKEN_KEY, value: TOKEN_VALUE },
          );
          await page.reload();
        });

        yield* inBrowser("verify startup Server Error satisfies minimum-lovable-product with zero raw code leaks", async () => {
          await page.getByText("Couldn’t load your account.", { exact: true }).waitFor();
          await page.getByText("Jive’s server ran into an error. Try again in a moment.", { exact: true }).waitFor();
          await page.getByRole("button", { name: "Retry", exact: true }).waitFor();
          expect(await page.getByText("Failed", { exact: true }).count()).toBe(0);
          const visibleText = await page.evaluate(() => document.body.innerText);
          expect(visibleText).not.toMatch(/\[CONVEX|Request ID|accounts:me|ConvexServerFault|ConvexError/i);
          expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        });

        yield* inBrowser("recover cleanly via Retry once the server returns", async () => {
          serverOutage = false;
          await page.getByRole("button", { name: "Retry", exact: true }).click();
          await page.getByRole("tab", { name: "Sessions", exact: true }).waitFor();
          await page.waitForFunction(() => Object.keys(sessionStorage).some((key) => key.includes("accounts=3Ame")));
        });

        yield* inBrowser("preserve cached accounts:me in sessionStorage and across reload during a subsequent Server Error", async () => {
          serverOutage = true;
          await setForeground(page, false);
          await setForeground(page, true);
          await page.getByText("Couldn’t verify your session. Jive’s server ran into an error. Try again in a moment.", { exact: true }).waitFor();
          expect(await page.getByText("Failed", { exact: true }).count()).toBe(0);
          expect(await page.evaluate(() => Object.keys(sessionStorage).some((key) => key.includes("accounts=3Ame")))).toBe(true);

          // Reloading during the outage opens onto the cached signed-in account instead of evicting the cache.
          await page.reload();
          await page.getByRole("tab", { name: "Sessions", exact: true }).waitFor();
          await page.getByText("Couldn’t verify your session. Jive’s server ran into an error. Try again in a moment.", { exact: true }).waitFor();
          expect(await page.getByRole("button", { name: "Retry", exact: true }).count()).toBe(0);
          expect(await page.evaluate(() => Object.keys(sessionStorage).some((key) => key.includes("accounts=3Ame")))).toBe(true);
        });

        yield* inBrowser("clear the session error banner once the server recovers", async () => {
          serverOutage = false;
          await setForeground(page, false);
          await setForeground(page, true);
          await page
            .getByText("Couldn’t verify your session. Jive’s server ran into an error. Try again in a moment.", { exact: true })
            .waitFor({ state: "detached" });
          await page.getByRole("tab", { name: "Sessions", exact: true }).waitFor();
        });

        expect(pageErrors).toEqual([]);
      }),
    ),
  );
}, 60_000);
