import { convexSiteUrl, convexUrl } from "@jive-sh/server-client";
import { expect, test } from "bun:test";
import { Effect, Option } from "effect";
import { ABSENT } from "../src/testDoubles/absent";
import { inBrowser, openWebsiteInBrowser } from "./support/browser";
import { setForeground } from "./support/foreground";
import { playServers, UNREACHABLE } from "./support/playServers";
import { serveWebsite } from "./support/website";
import { getStored } from "./support/read";

const TOKEN = "jive.session.token";
const EXPIRY = "jive.session.expiresAt";

test("the website renews on visible activity and returns to sign in when renewal refuses", async () => {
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
        let renewals = 0;
        let keychainReads = 0;
        let expired = false;
        let offline = false;
        const expiry = (number: number) => 4_000_000_000_000 + number;
        const expectExpiry = (number: number) =>
          page.waitForFunction(({ key, value }) => window.inPage.stored(key).includes(value), { key: EXPIRY, value: String(expiry(number)) });

        yield* inBrowser("launch and persist expiry, coalescing the first signed-in reads", async () => {
          await page.addInitScript(() => {
            const now = Date.now.bind(Date);
            let offset = 0;
            Date.now = () => now() + offset;
            window.addEventListener("advance-fixture-clock", () => {
              offset += 300_001;
            });
          });
          await playServers(page, {
            origin,
            answer: async ({ name: called, args, url }) => {
              let value: unknown;
              switch (called) {
                case "sessions:renew":
                  expect(url.pathname).toBe("/api/mutation");
                  expect(args).toEqual({ sessionToken: "session-renewal-fixture" });
                  ++renewals;
                  if (offline) return UNREACHABLE;
                  value = expired ? ABSENT : { username: "fixture-account", sessionExpiresAt: expiry(renewals) };
                  break;
                case "accounts:me":
                  value = { username: "fixture-account", createdAt: 0, passkeys: [] };
                  break;
                case "accounts:preferences":
                  value = {};
                  break;
                case "linkedDevices:list":
                  value = { activeWithinMs: 300_000, devices: [] };
                  break;
                case "keychain:list":
                  ++keychainReads;
                  value = { passkeys: [] };
                  break;
                default:
                  return UNREACHABLE;
              }
              return value;
            },
          });
          await page.goto(origin);
          await page.getByRole("button", { name: "Sign in", exact: true }).waitFor();
          expect(renewals).toBe(0);
          await page.evaluate((key) => sessionStorage.setItem(key, "session-renewal-fixture"), TOKEN);
          await page.reload();
          await page.getByRole("tab", { name: "Sessions" }).waitFor();
          await expectExpiry(1);
          await page.getByRole("tab", { name: "Keychain" }).click();
          await page.getByText("Passkeys", { exact: true }).waitFor();
          expect(renewals).toBe(1);
        });

        yield* inBrowser("a hidden read does not renew, while one return makes one request", async () => {
          await page.getByRole("tab", { name: "Sessions" }).click();
          await setForeground(page, false);
          await page.evaluate(() => {
            window.dispatchEvent(new Event("advance-fixture-clock"));
            window.history.pushState({}, "", "/keychain");
            window.dispatchEvent(new PopStateEvent("popstate"));
          });
          await page.getByText("Passkeys", { exact: true }).waitFor();
          expect(keychainReads).toBe(2);
          expect(renewals).toBe(1);
          await setForeground(page, true);
          await expectExpiry(2);
          await page.getByText("Passkeys", { exact: true }).waitFor();
          expect(renewals).toBe(2);
        });

        yield* inBrowser("visible input and the resulting read share the next activity renewal", async () => {
          await page.evaluate(() => window.dispatchEvent(new Event("advance-fixture-clock")));
          await page.getByRole("tab", { name: "Sessions" }).click();
          await expectExpiry(3);
          await page.getByRole("tab", { name: "Sessions" }).waitFor();
          await page.getByRole("tab", { name: "Keychain" }).click();
          await page.getByText("Passkeys", { exact: true }).waitFor();
          expect(renewals).toBe(3);
        });

        yield* inBrowser("a renewal outage preserves the account and expiry, and null clears both", async () => {
          offline = true;
          await setForeground(page, false);
          await setForeground(page, true);
          await page
            .getByText("Couldn’t verify your session. Couldn’t reach Jive’s server. Check your internet connection and try again.", { exact: true })
            .waitFor();
          await page.getByText("Passkeys", { exact: true }).waitFor();
          expect(await getStored(page, EXPIRY)).toEqual(Option.some(String(expiry(3))));
          expect(renewals).toBe(4);
          offline = false;
          expired = true;
          await setForeground(page, false);
          await setForeground(page, true);
          await page.getByRole("button", { name: "Sign in", exact: true }).waitFor();
          await page.waitForFunction((keys) => keys.every((key) => window.inPage.stored(key).length === 0), [TOKEN, EXPIRY]);
          expect(renewals).toBe(5);
          expect(await page.getByRole("tab", { name: "Sessions" }).count()).toBe(0);
          expect(
            await page
              .getByText("Couldn’t verify your session. Couldn’t reach Jive’s server. Check your internet connection and try again.", { exact: true })
              .count(),
          ).toBe(0);
        });
        expect(pageErrors).toEqual([]);
      }),
    ),
  );
}, 45_000);
