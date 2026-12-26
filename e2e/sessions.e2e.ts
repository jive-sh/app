import { convexSiteUrl, convexUrl } from "@jive-sh/server-client";
import { expect, test } from "bun:test";
import { Effect, Option } from "effect";
import { mkdirSync } from "node:fs";
import { ABSENT } from "../src/testDoubles/absent";
import { inBrowser, openWebsiteInBrowser } from "./support/browser";
import { playServers, UNREACHABLE } from "./support/playServers";
import { serveWebsite } from "./support/website";
import { getAttribute } from "./support/read";
import { textArg } from "./support/postedCall";

const now = Date.now();
const current = {
  deviceId: "current",
  name: "Pocket phone",
  kind: "phone",
  thisDevice: true,
  signedIn: true,
  activeNow: true,
  sessionAdmin: false,
  sessionStartedAt: now - 28 * 60_000,
};
const other = {
  deviceId: "other",
  name: "Work laptop",
  kind: "computer",
  thisDevice: false,
  signedIn: true,
  activeNow: false,
  sessionAdmin: true,
  trusted: true,
  lastActiveAt: now - 3 * 3_600_000,
  sessionStartedAt: now - 48 * 3_600_000,
};
const matrix = [360, 412].flatMap((width) =>
  (["flat", "boxed"] as const).flatMap((style) => (["light", "dark"] as const).map((scheme) => ({ width, style, scheme }))),
);

test.each(matrix)(
  "Sessions on a $width px phone in $scheme with $style tabs",
  async ({ width, style, scheme }) => {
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
          let admin = true;
          let showOther = true;
          const forgotten: string[] = [];
          const loggedOut: string[] = [];
          mkdirSync(".e2e/layout", { recursive: true });
          const capture = (name: string) => page.screenshot({ path: `.e2e/layout/sessions-${width}-${style}-${scheme}-${name}.png` });
          const thisDevice = page.getByRole("group", { name: "This device", exact: true });
          const otherDevice = page.getByRole("group", { name: "Device Work laptop", exact: true });
          const ownLogOut = thisDevice.getByRole("button", { name: "Log out", exact: true });
          const otherLogOut = otherDevice.getByRole("button", { name: "Log out Work laptop", exact: true });
          const forget = otherDevice.getByRole("button", { name: "Forget Work laptop", exact: true });
          const confirm = otherDevice.getByRole("button", { name: "Confirm forget Work laptop", exact: true });
          const adminSwitch = (checked: boolean) => thisDevice.getByRole("switch", { name: "Session admin", checked });

          yield* inBrowser("load the page and read the session admin controls", async () => {
            await page.setViewportSize({ width, height: width === 360 ? 640 : 915 });
            await page.emulateMedia({ colorScheme: scheme });
            await playServers(page, {
              origin,
              answer: async ({ name: called, args }) => {
                let value: unknown;
                switch (called) {
                  case "sessions:renew":
                    value = { username: "fixture-account", sessionExpiresAt: now + 120_000 };
                    break;
                  case "accounts:me":
                    value = { username: "fixture-account", createdAt: 0, passkeys: [] };
                    break;
                  case "accounts:preferences":
                    value = { appearance: "system", tabStyle: style };
                    break;
                  case "linkedDevices:list":
                    value = {
                      activeWithinMs: 300_000,
                      devices: showOther ? [other, { ...current, sessionAdmin: admin }] : [{ ...current, sessionAdmin: admin }],
                    };
                    break;
                  case "linkedDevices:forget":
                    forgotten.push(textArg({ args }, "deviceId"));
                    showOther = false;
                    value = ABSENT;
                    break;
                  case "sessions:signOut":
                    loggedOut.push(textArg({ args }, "sessionToken"));
                    value = ABSENT;
                    break;
                  default:
                    return UNREACHABLE;
                }
                return value;
              },
            });
            await page.goto(origin);
            await page.getByRole("button", { name: "Sign in", exact: true }).waitFor();
            await page.evaluate(() => sessionStorage.setItem("jive.session.token", "fixture-session"));
            await page.reload();
            await adminSwitch(true).waitFor();
            await page.getByRole("tab", { name: "Sessions", exact: true, selected: true }).waitFor();
            await thisDevice.getByText("● Online now", { exact: true }).waitFor();
            await thisDevice.getByText(/^Started /).waitFor();
            await otherDevice.getByText(/^○ Last seen /).waitFor();
            await otherDevice.getByText(/^Started /).waitFor();
            await otherDevice.getByText("Session admin", { exact: true }).waitFor();
            await ownLogOut.waitFor();
            await otherLogOut.waitFor();
            await forget.waitFor();
            expect(await getAttribute(page.getByRole("group").first(), "aria-label")).toEqual(Option.some("This device"));
            expect(await page.getByText("Linked Devices", { exact: true }).count()).toBe(0);
            expect(await page.getByText("Remote approval", { exact: true }).count()).toBe(0);
            expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
            await capture("admin");
          });

          yield* inBrowser("confirming and cancelling Forget are distinct", async () => {
            await forget.click();
            await otherDevice.getByText("Forget Work laptop?", { exact: true }).waitFor();
            await confirm.waitFor();
            expect(forgotten).toEqual([]);
            await capture("confirm-forget");
            await otherDevice.getByRole("button", { name: "Cancel", exact: true }).click();
            expect(await confirm.count()).toBe(0);
            expect(forgotten).toEqual([]);
          });

          yield* inBrowser("plain devices can log themselves out and have no remote actions", async () => {
            admin = false;
            await page.reload();
            await adminSwitch(false).waitFor();
            await ownLogOut.waitFor();
            await otherDevice.waitFor();
            expect(await otherLogOut.count()).toBe(0);
            expect(await forget.count()).toBe(0);
            await capture("plain");
          });

          yield* inBrowser("confirmed Forget removes the other row, and own Log out takes one tap", async () => {
            admin = true;
            await page.reload();
            await forget.click();
            await confirm.click();
            await otherDevice.waitFor({ state: "detached" });
            expect(forgotten).toEqual(["other"]);
            await capture("one");
            await ownLogOut.click();
            await page.getByRole("button", { name: "Sign in", exact: true }).waitFor();
            expect(loggedOut).toEqual(["fixture-session"]);
          });
          expect(pageErrors).toEqual([]);
        }),
      ),
    );
  },
  45_000,
);
