import { convexSiteUrl, convexUrl, type api } from "@jive-sh/server-client";
import { expect, test } from "bun:test";
import { Effect } from "effect";
import { mkdirSync } from "node:fs";
import type { FunctionReturnType } from "../src/convex/functions";
import type { TabStyle } from "../src/preferences";
import { inBrowser, openWebsiteInBrowser } from "./support/browser";
import { serveWebsite } from "./support/website";

type GitIdentity = FunctionReturnType<typeof api.accounts.gitIdentity>;

const empty = { gitUsername: null, gitEmail: null };
const longIdentity = {
  gitUsername: "A".repeat(128),
  gitEmail: "e".repeat(64) + "@" + ["a".repeat(63), "b".repeat(63), "c".repeat(58), "io"].join("."),
};

test("Profile saves both private Git fields together, clears one, and fits all four account tabs", async () => {
  await Effect.runPromise(Effect.scoped(Effect.gen(function* () {
    const { origin } = yield* serveWebsite();
    const { page, pageErrors } = yield* openWebsiteInBrowser({ origin, productionServerUrl: convexUrl, localServerUrl: origin, productionSiteUrl: convexSiteUrl, localSiteUrl: origin });
    let identity: GitIdentity = empty;
    let tabStyle: TabStyle = "flat";
    const writes: Array<Record<string, unknown>> = [];
    mkdirSync(".e2e/layout", { recursive: true });
    yield* inBrowser("route reads and mutations to the Profile fixture", () => page.route("**/*", async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin === origin) return await route.continue();
      if (url.origin !== convexUrl && url.origin !== convexSiteUrl) return await route.abort();
      const headers = { "access-control-allow-origin": origin, "access-control-allow-headers": "*" };
      if (request.method() === "OPTIONS") return await route.fulfill({ status: 204, headers });
      if (url.pathname === "/device-check-in") return await route.fulfill({ status: 200, headers, json: { status: "recorded" } });
      const body = request.postDataJSON() as { path?: string; args?: Array<Record<string, unknown>> } | null;
      const args = body?.args?.[0];
      let value: unknown;
      switch (body?.path?.replace(".js:", ":")) {
        case "sessions:renew":
          value = { username: "fixture-account", sessionExpiresAt: Date.now() + 60_000 };
          break;
        case "accounts:me":
          value = { username: "jive-account", createdAt: 0, passkeys: [] };
          break;
        case "accounts:gitIdentity":
          value = identity;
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
        case "accounts:setGitIdentity": {
          writes.push(args ?? {});
          if (args?.gitEmail === "invalid") {
            const error = "Enter a valid Git email address.";
            return await route.fulfill({ status: 200, headers, json: { status: "error", errorData: error, errorMessage: error, logLines: [] } });
          }
          const normalized = (input: unknown, existing: string | null) => input === undefined ? existing : typeof input === "string" ? input.trim() || null : null;
          identity = { gitUsername: normalized(args?.gitUsername, identity.gitUsername), gitEmail: normalized(args?.gitEmail, identity.gitEmail) };
          value = identity;
          break;
        }
        default:
          return await route.abort();
      }
      await route.fulfill({ status: 200, headers, json: { status: "success", value, logLines: [] } });
    }));
    yield* inBrowser("set the fixture session", () => page.addInitScript(() => sessionStorage.setItem("jive.session.token", "profile-session")));
    const field = (label: string) => page.getByRole("textbox", { name: label, exact: true });
    const button = (label: string) => page.getByRole("button", { name: label, exact: true });
    const navigation = (label: string) => page.getByRole("tab", { name: label, exact: true });

    yield* inBrowser("display the empty Profile on a small phone", async () => {
      await page.setViewportSize({ width: 360, height: 640 });
      await page.goto(origin + "/profile");
      await button("Change").waitFor();
      expect(await page.getByText("Not set", { exact: true }).count()).toBe(2);
      await page.screenshot({ path: ".e2e/layout/profile-empty.png" });
    });
    yield* inBrowser("save both fields in one write", async () => {
      await button("Change").click();
      expect(await field("Git username").getAttribute("maxlength")).toBe("128");
      expect(await field("Git email").getAttribute("maxlength")).toBe("254");
      await field("Git username").fill("  Jive Author  ");
      await field("Git email").fill("author@example.com");
      await button("Save").click();
      await page.getByText("Jive Author", { exact: true }).waitFor();
      expect(writes).toEqual([{ sessionToken: "profile-session", gitUsername: "  Jive Author  ", gitEmail: "author@example.com" }]);
    });
    yield* inBrowser("clear Git email alone and keep Git username", async () => {
      await button("Change").click();
      await button("Clear Git email").click();
      await button("Save").click();
      await page.getByText("Not set", { exact: true }).waitFor();
      expect(writes[1]).toEqual({ sessionToken: "profile-session", gitEmail: null });
      expect(await page.getByText("Jive Author", { exact: true }).count()).toBe(1);
    });
    yield* inBrowser("show the validation label, retain the draft and cancel", async () => {
      await button("Change").click();
      await field("Git email").fill("invalid");
      await button("Save").click();
      await page.getByText("Invalid Git email", { exact: true }).waitFor();
      expect(await field("Git email").inputValue()).toBe("invalid");
      await button("Cancel").click();
      expect(await page.getByText("Not set", { exact: true }).count()).toBe(1);
      await navigation("Preferences").click();
      await page.getByRole("radiogroup", { name: "Appearance", exact: true }).waitFor();
      expect(await page.getByText("Username", { exact: true }).count()).toBe(0);
      expect(await button("Change username").count()).toBe(0);
    });
    identity = longIdentity;
    for (const style of ["flat", "boxed"] as const) {
      yield* inBrowser(`capture Profile with ${style} tabs and maximum-length values`, async () => {
        tabStyle = style;
        await page.goto(origin + "/profile");
        await page.getByText(longIdentity.gitEmail, { exact: true }).waitFor();
        await page.waitForFunction((boxed) => {
          const tab = document.querySelector('[role="tab"][aria-label="Profile"]');
          return tab !== null && (getComputedStyle(tab).borderBottomWidth === "0px") === boxed;
        }, style === "boxed");
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        expect(await page.getByText(longIdentity.gitEmail, { exact: true }).evaluate((value) => value.scrollWidth <= value.clientWidth)).toBe(true);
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
        await page.getByText(longIdentity.gitEmail, { exact: true }).waitFor();
        await page.screenshot({ path: `.e2e/layout/profile-long-${style}.png` });
        await button("Change").click();
        await page.screenshot({ path: `.e2e/layout/profile-edit-${style}.png` });
        expect(clipped).toEqual([]);
      });
    }
    identity = empty;
    for (const style of ["flat", "boxed"] as const) for (const width of [360, 412]) {
      yield* inBrowser(`check the Username move at ${width}px with ${style} tabs`, async () => {
        tabStyle = style;
        await page.setViewportSize({ width, height: width === 360 ? 640 : 915 });
        await page.goto(origin + "/profile");
        await page.getByRole("group", { name: "Git email", exact: true }).waitFor();
        await page.waitForFunction((boxed) => {
          const tab = document.querySelector('[role="tab"][aria-label="Profile"]');
          return tab !== null && (getComputedStyle(tab).borderBottomWidth === "0px") === boxed;
        }, style === "boxed");
        const rows = page.getByRole("group").filter({ has: page.getByText(/^(?:Username|Git username|Git email)$/, { exact: true }) });
        expect(await rows.evaluateAll((elements) => elements.map((element) => element.getAttribute("aria-label")))).toEqual(["Account name", "Git username", "Git email"]);
        await page.getByLabel("Username", { exact: true }).filter({ hasText: "jive-account" }).waitFor();
        const name = `${width}-${style}`;
        await page.screenshot({ path: `.e2e/layout/username-profile-${name}.png` });
        await button("Change username").click();
        expect(await field("New username").inputValue()).toBe("jive-account");
        await field("New username").fill("updated-name");
        await page.screenshot({ path: `.e2e/layout/username-edit-${name}.png` });
        await button("Cancel").click();
        await page.getByLabel("Username", { exact: true }).filter({ hasText: "jive-account" }).waitFor();
        await navigation("Preferences").click();
        for (const label of ["Tab style", "Appearance", "Theme"]) await page.getByRole("radiogroup", { name: label, exact: true }).waitFor();
        expect(await page.getByText("Username", { exact: true }).count()).toBe(0);
        expect(await button("Change").count()).toBe(0);
        expect(await button("Change username").count()).toBe(0);
        await page.screenshot({ path: `.e2e/layout/username-preferences-${name}.png` });
      });
    }
    expect(pageErrors).toEqual([]);
  })));
}, 40_000);
