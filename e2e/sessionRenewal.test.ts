import { convexSiteUrl, convexUrl } from "@jive-sh/server-client";
import { expect, test } from "bun:test";
import { Effect } from "effect";
import { inBrowser, openWebsiteInBrowser } from "./support/browser";
import { setForeground } from "./support/foreground";
import { serveWebsite } from "./support/website";

const TOKEN = "jive.session.token";
const EXPIRY = "jive.session.expiresAt";

test("the website renews on visible activity and returns to sign in when renewal refuses", async () => {
  await Effect.runPromise(Effect.scoped(Effect.gen(function* () {
    const { origin } = yield* serveWebsite();
    const { page, pageErrors } = yield* openWebsiteInBrowser({
      origin, productionServerUrl: convexUrl, localServerUrl: origin,
      productionSiteUrl: convexSiteUrl, localSiteUrl: origin,
    });
    let renewals = 0;
    let keychainReads = 0;
    const passkey = page.getByRole("group", { name: "Passkey This browser", exact: true });
    let expired = false;
    let offline = false;
    const expiry = (number: number) => 4_000_000_000_000 + number;
    const expectExpiry = (number: number) => page.waitForFunction(
      ({ key, value }) => sessionStorage.getItem(key) === value, { key: EXPIRY, value: String(expiry(number)) },
    );

    yield* inBrowser("launch and persist expiry, coalescing the first signed-in reads", async () => {
      await page.addInitScript(() => {
        const now = Date.now.bind(Date);
        let offset = 0;
        Date.now = () => now() + offset;
        window.addEventListener("advance-fixture-clock", () => { offset += 300_001; });
      });
      await page.route("**/*", async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        if (url.origin === origin) return await route.continue();
        if (url.origin !== convexUrl && url.origin !== convexSiteUrl) return await route.abort();
        const headers = { "access-control-allow-origin": origin, "access-control-allow-headers": "*" };
        if (request.method() === "OPTIONS") return await route.fulfill({ status: 204, headers });
        if (url.pathname === "/device-check-in") return await route.fulfill({ status: 200, headers, json: { status: "recorded" } });
        const body = request.postDataJSON();
        let value: unknown;
        switch (body?.path?.replace(".js:", ":")) {
          case "sessions:renew":
            expect(url.pathname).toBe("/api/mutation");
            expect(body.args[0]).toEqual({ sessionToken: "session-renewal-fixture" });
            ++renewals;
            if (offline) return await route.abort();
            value = expired ? null : { username: "fixture-account", sessionExpiresAt: expiry(renewals) };
            break;
          case "accounts:me": value = { username: "fixture-account", createdAt: 0, passkeys: [] }; break;
          case "accounts:preferences": value = {}; break;
          case "linkedDevices:list": value = { activeWithinMs: 300_000, devices: [] }; break;
          case "keychain:list":
            ++keychainReads;
            value = { passkeys: [{ passkeyId: "first", name: "This browser", addedAt: 0, usedByThisDevice: true }] };
            break;
          default: return await route.abort();
        }
        await route.fulfill({ status: 200, headers, json: { status: "success", value, logLines: [] } });
      });
      await page.goto(origin);
      await page.getByRole("button", { name: "Sign in", exact: true }).waitFor();
      expect(renewals).toBe(0);
      await page.evaluate((key) => sessionStorage.setItem(key, "session-renewal-fixture"), TOKEN);
      await page.reload();
      await page.getByRole("tab", { name: "Sessions" }).waitFor();
      await expectExpiry(1);
      await page.getByRole("tab", { name: "Keychain" }).click();
      await passkey.waitFor();
      expect(await passkey.getByRole("button", { name: /^Remove / }).count()).toBe(0);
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
      await passkey.waitFor();
      expect(keychainReads).toBe(2);
      expect(renewals).toBe(1);
      await setForeground(page, true);
      await expectExpiry(2);
      await passkey.waitFor();
      expect(renewals).toBe(2);
    });

    yield* inBrowser("visible input and the resulting read share the next activity renewal", async () => {
      await page.evaluate(() => window.dispatchEvent(new Event("advance-fixture-clock")));
      await page.getByRole("tab", { name: "Sessions" }).click();
      await expectExpiry(3);
      await page.getByRole("tab", { name: "Sessions" }).waitFor();
      await page.getByRole("tab", { name: "Keychain" }).click();
      await passkey.waitFor();
      expect(renewals).toBe(3);
    });

    yield* inBrowser("a renewal outage preserves the account and expiry, and null clears both", async () => {
      offline = true;
      await setForeground(page, false);
      await setForeground(page, true);
      await page.getByText("Offline", { exact: true }).waitFor();
      await passkey.waitFor();
      expect(await page.evaluate((key) => sessionStorage.getItem(key), EXPIRY)).toBe(String(expiry(3)));
      expect(renewals).toBe(4);
      offline = false;
      expired = true;
      await setForeground(page, false);
      await setForeground(page, true);
      await page.getByRole("button", { name: "Sign in", exact: true }).waitFor();
      await page.waitForFunction(([token, expiry]) => sessionStorage.getItem(token!) === null && sessionStorage.getItem(expiry!) === null, [TOKEN, EXPIRY]);
      expect(renewals).toBe(5);
      expect(await page.getByRole("tab", { name: "Sessions" }).count()).toBe(0);
      expect(await page.getByText("Offline", { exact: true }).count()).toBe(0);
    });
    expect(pageErrors).toEqual([]);
  })));
}, 45_000);
