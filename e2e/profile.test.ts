import { convexSiteUrl, convexUrl } from "@jive-sh/server-client";
import { expect, test } from "bun:test";
import { Effect, Option, Schema } from "effect";
import { mkdirSync } from "node:fs";
import type { TabStyle } from "../src/preferences";
import { inBrowser, openWebsiteInBrowser } from "./support/browser";
import { serveWebsite } from "./support/website";

const profileSession = "profile-session";
const isCall = Schema.is(Schema.Struct({ path: Schema.String, args: Schema.Array(Schema.Unknown) }));
const decodeUsernameChange = Schema.decodeUnknownOption(Schema.Struct({
  sessionToken: Schema.Literal(profileSession),
  username: Schema.String,
}), { onExcessProperty: "error" });

test("Profile edits only the Jive username and fits all four account tabs", async () => {
  await Effect.runPromise(Effect.scoped(Effect.gen(function* () {
    const { origin } = yield* serveWebsite();
    const { page, pageErrors } = yield* openWebsiteInBrowser({ origin, productionServerUrl: convexUrl, localServerUrl: origin, productionSiteUrl: convexSiteUrl, localSiteUrl: origin });
    let username = "jive-account";
    let tabStyle: TabStyle = "flat";
    const unexpectedAccountCalls: string[] = [];
    const usernameWrites: string[] = [];
    mkdirSync(".e2e/layout", { recursive: true });
    yield* inBrowser("route reads and mutations to the Profile fixture", () => page.route("**/*", async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin === origin) return await route.continue();
      if (url.origin !== convexUrl && url.origin !== convexSiteUrl) return await route.abort();
      const headers = { "access-control-allow-origin": origin, "access-control-allow-headers": "*" };
      if (request.method() === "OPTIONS") return await route.fulfill({ status: 204, headers });
      if (url.pathname === "/device-check-in") return await route.fulfill({ status: 200, headers, json: { status: "recorded" } });
      const body: unknown = request.postDataJSON();
      if (!isCall(body)) return await route.abort();
      const path = body.path.replace(".js:", ":");
      let value: unknown;
      switch (path) {
        case "sessions:renew":
          value = { username, sessionExpiresAt: Date.now() + 60_000 };
          break;
        case "accounts:me":
          value = { username, createdAt: 0, passkeys: [] };
          break;
        case "accounts:preferences":
          value = { tabStyle };
          break;
        case "linkedDevices:list":
          value = { activeWithinMs: 300_000, devices: [] };
          break;
        case "keychain:list":
          value = { sshPublicKey: "fixture-public-key", passkeys: [] };
          break;
        case "accounts:setUsername": {
          const maybeChange = decodeUsernameChange(body.args[0]);
          if (url.pathname !== "/api/mutation" || body.args.length !== 1 || Option.isNone(maybeChange)) {
            unexpectedAccountCalls.push(path);
            return await route.abort();
          }
          username = maybeChange.value.username;
          usernameWrites.push(username);
          value = { username };
          break;
        }
        default:
          if (path.startsWith("accounts:")) unexpectedAccountCalls.push(path);
          return await route.abort();
      }
      await route.fulfill({ status: 200, headers, json: { status: "success", value, logLines: [] } });
    }));
    yield* inBrowser("set the fixture session once", async () => {
      await page.goto(origin);
      await page.evaluate((session) => sessionStorage.setItem("jive.session.token", session), profileSession);
    });
    const field = (label: string) => page.getByRole("textbox", { name: label, exact: true });
    const button = (label: string) => page.getByRole("button", { name: label, exact: true });
    const navigation = (label: string) => page.getByRole("tab", { name: label, exact: true });

    for (const style of ["flat", "boxed"] as const) for (const width of [360, 412]) {
      yield* inBrowser(`check Profile at ${width}px with ${style} tabs`, async () => {
        tabStyle = style;
        await page.setViewportSize({ width, height: width === 360 ? 640 : 915 });
        await page.goto(origin + "/profile");
        await page.getByRole("group", { name: "Account name", exact: true }).waitFor();
        await page.waitForFunction((boxed) => {
          const tab = document.querySelector('[role="tab"][aria-label="Profile"]');
          return tab !== null && (getComputedStyle(tab).borderBottomWidth === "0px") === boxed;
        }, style === "boxed");
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        const labels = ["Sessions", "Keychain", "Preferences", "Profile"];
        const clipped = [];
        for (const selected of labels) {
          await navigation(selected).click();
          await page.getByRole("tab", { name: selected, selected: true, exact: true }).waitFor();
          for (const label of labels) {
            const widths = await navigation(label).evaluate((tab) => {
              const walker = document.createTreeWalker(tab, NodeFilter.SHOW_TEXT);
              const text = walker.nextNode();
              if (!text?.parentElement) return { available: 0, needed: Infinity };
              const style = getComputedStyle(text.parentElement);
              const context = document.createElement("canvas").getContext("2d")!;
              context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
              return { available: text.parentElement.clientWidth, needed: Math.ceil(context.measureText(text.textContent ?? "").width) };
            });
            if (widths.needed > widths.available + 1) clipped.push({ style, selected, label, ...widths });
          }
        }
        expect(clipped).toEqual([]);
        expect(new URL(page.url()).pathname).toBe("/profile");
        await page.getByLabel("Username", { exact: true }).filter({ hasText: "jive-account" }).waitFor();
        expect(await page.getByText(/^(?:Git username|Git email)$/).count()).toBe(0);
        expect(await button("Change").count()).toBe(0);
        const name = `${width}-${style}`;
        await page.screenshot({ path: `.e2e/layout/username-profile-${name}.png` });
        await button("Change username").click();
        expect(await field("New username").inputValue()).toBe("jive-account");
        expect(await page.getByRole("textbox").count()).toBe(1);
        await field("New username").fill("updated-name");
        await page.screenshot({ path: `.e2e/layout/username-edit-${name}.png` });
        await button("Cancel").click();
        await button("Change username").waitFor();
        expect(await field("New username").count()).toBe(0);
        await page.getByLabel("Username", { exact: true }).filter({ hasText: "jive-account" }).waitFor();
        await navigation("Preferences").click();
        for (const label of ["Tab style", "Appearance", "Theme"]) await page.getByRole("radiogroup", { name: label, exact: true }).waitFor();
        expect(await page.getByText("Username", { exact: true }).count()).toBe(0);
        expect(await button("Change").count()).toBe(0);
        expect(await button("Change username").count()).toBe(0);
        await page.screenshot({ path: `.e2e/layout/username-preferences-${name}.png` });
      });
    }
    expect(usernameWrites).toEqual([]);
    yield* inBrowser("save the Jive username from Profile", async () => {
      await navigation("Profile").click();
      await button("Change username").click();
      await field("New username").fill("updated-name");
      await button("Save").click();
      await button("Change username").waitFor();
      await page.getByLabel("Username", { exact: true }).filter({ hasText: "updated-name" }).waitFor();
      await page.reload();
      await page.getByLabel("Username", { exact: true }).filter({ hasText: "updated-name" }).waitFor();
    });
    expect(usernameWrites).toEqual(["updated-name"]);
    expect(unexpectedAccountCalls).toEqual([]);
    expect(pageErrors).toEqual([]);
  })));
}, 40_000);
