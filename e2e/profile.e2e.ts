import { convexSiteUrl, convexUrl } from "@jive-sh/server-client";
import { expect, test } from "bun:test";
import { Effect, Option } from "effect";
import { mkdirSync } from "node:fs";

import type { TabStyle } from "../src/preferences";
import { ABSENT } from "../src/testDoubles/absent";
import { inBrowser, openWebsiteInBrowser } from "./support/browser";
import { playServers, refuse, UNREACHABLE } from "./support/playServers";
import { serveWebsite } from "./support/website";
import { textArg } from "./support/postedCall";
import { getAttribute } from "./support/read";

/** An account's Git identity as the server answers it. */
interface GitIdentity {
  readonly gitUsername: unknown;
  readonly gitEmail: unknown;
}
const empty: GitIdentity = { gitUsername: ABSENT, gitEmail: ABSENT };
const longIdentity = {
  gitUsername: "A".repeat(128),
  gitEmail: "e".repeat(64) + "@" + ["a".repeat(63), "b".repeat(63), "c".repeat(58), "io"].join("."),
};

test("Profile saves both private Git fields together, clears one, and fits all four account tabs", async () => {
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
        let identity: GitIdentity = empty;
        let tabStyle: TabStyle = "flat";
        const writes: Array<Record<string, unknown>> = [];
        mkdirSync(".e2e/layout", { recursive: true });
        yield* inBrowser("route reads and mutations to the Profile fixture", () =>
          playServers(page, {
            origin,
            answer: async ({ name: called, args }) => {
              let value: unknown;
              switch (called) {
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
                  value = { passkeys: [] };
                  break;
                case "accounts:setGitIdentity": {
                  writes.push(args);
                  if (args.gitEmail === "invalid") {
                    const error = "Enter a valid Git email address.";
                    return refuse(error);
                  }
                  /** What a field holds after the write: what it held when the write doesn't name it, and nothing for a blank text. */
                  const normalized = (field: keyof GitIdentity): unknown => {
                    const typed = textArg({ args }, field).trim();
                    return !(field in args) ? identity[field] : typed === "" ? ABSENT : typed;
                  };
                  identity = { gitUsername: normalized("gitUsername"), gitEmail: normalized("gitEmail") };
                  value = identity;
                  break;
                }
                default:
                  return UNREACHABLE;
              }
              return value;
            },
          }),
        );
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
          expect(await getAttribute(field("Git username"), "maxlength")).toEqual(Option.some("128"));
          expect(await getAttribute(field("Git email"), "maxlength")).toEqual(Option.some("254"));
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
          expect(writes.slice(1)).toEqual([{ sessionToken: "profile-session", gitEmail: ABSENT }]);
          expect(await page.getByText("Jive Author", { exact: true }).count()).toBe(1);
        });
        yield* inBrowser("show the validation label, retain the draft and cancel", async () => {
          await button("Change").click();
          await field("Git email").fill("invalid");
          await button("Save").click();
          await page
            .getByText("Couldn’t save your Git identity. That doesn’t look like a valid Git email address. Enter a valid email address and try again.", {
              exact: true,
            })
            .waitFor();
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
              const tabs = window.inPage.all(Element, '[role="tab"][aria-label="Profile"]');
              return tabs.some((tab) => (getComputedStyle(tab).borderBottomWidth === "0px") === boxed);
            }, style === "boxed");
            expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
            expect(await page.getByText(longIdentity.gitEmail, { exact: true }).evaluate((value) => value.scrollWidth <= value.clientWidth)).toBe(true);
            const labels = ["Sessions", "Approvals", "Keychain", "Preferences", "Profile"];
            const clipped = [];
            for (const selected of labels) {
              await navigation(selected).click();
              await page.getByRole("tab", { name: selected, selected: true, exact: true }).waitFor();
              for (const label of labels) {
                const widths = await navigation(label).evaluate((tab) => {
                  const { all, Arr, Option } = window.inPage;
                  const maybeText = Arr.findFirst([tab, ...all(Element, "*", tab)], (element) =>
                    Array.from(element.childNodes).some((child) => child instanceof Text),
                  );
                  return Option.match(maybeText, {
                    onNone: () => ({ available: 0, needed: Infinity }),
                    onSome: (holder) => {
                      const style = getComputedStyle(holder);
                      const context = Option.getOrThrow(Option.fromNullOr(document.createElement("canvas").getContext("2d")));
                      context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
                      return { available: holder.clientWidth, needed: Math.ceil(context.measureText(holder.textContent).width) };
                    },
                  });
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
        for (const style of ["flat", "boxed"] as const)
          for (const width of [360, 412]) {
            yield* inBrowser(`check the Username move at ${width}px with ${style} tabs`, async () => {
              tabStyle = style;
              await page.setViewportSize({ width, height: width === 360 ? 640 : 915 });
              await page.goto(origin + "/profile");
              await page.getByRole("group", { name: "Git email", exact: true }).waitFor();
              await page.waitForFunction((boxed) => {
                const tabs = window.inPage.all(Element, '[role="tab"][aria-label="Profile"]');
                return tabs.some((tab) => (getComputedStyle(tab).borderBottomWidth === "0px") === boxed);
              }, style === "boxed");
              const rows = page.getByRole("group").filter({ has: page.getByText(/^(?:Username|Git username|Git email)$/, { exact: true }) });
              expect(await rows.evaluateAll((elements) => elements.map((element) => window.inPage.attribute(element, "aria-label")))).toEqual([
                "Account name",
                "Git username",
                "Git email",
              ]);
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
      }),
    ),
  );
}, 40_000);
