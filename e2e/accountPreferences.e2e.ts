import { convexSiteUrl, convexUrl, type api } from "@jive-sh/server-client";
import { expect, test } from "bun:test";
import { Effect, Option } from "effect";
import { mkdirSync } from "node:fs";
import type { Page } from "playwright";
import type { FunctionReturnType } from "../src/convex/functions";
import { LEGACY_KEYS } from "../src/preferenceStorage/interface";
import { ABSENT } from "../src/testDoubles/absent";
import { inBrowser, openWebsiteInBrowser } from "./support/browser";
import { setForeground } from "./support/foreground";
import { playServers, refuse, UNREACHABLE } from "./support/playServers";
import { serveWebsite } from "./support/website";
import { getStored } from "./support/read";

type Preferences = FunctionReturnType<typeof api.accounts.preferences>;

type Account = "first" | "second" | "legacy";
const DEAD_SESSION = "The session token opens no live session. Sign in again.";

test("account preferences follow the account, roll back failures, and migrate the old device choices once", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const { origin } = yield* serveWebsite();
        const local = { origin, productionServerUrl: convexUrl, localServerUrl: origin, productionSiteUrl: convexSiteUrl, localSiteUrl: origin };
        const first = yield* openWebsiteInBrowser(local);
        const other = yield* openWebsiteInBrowser(local);
        const sessions = new Map<string, Account>();
        const values: Record<Account, Preferences> = { first: {}, second: {}, legacy: { theme: "paper" } };
        const writes: Array<{ account: Account; changes: Preferences }> = [];
        const readSaved = (page: Page) => page.evaluate(() => Object.entries(sessionStorage).filter(([key]) => key.startsWith("live-data/")));
        const nextFailure = Promise.withResolvers<void>();
        const cacheReadStarted = Promise.withResolvers<void>();
        const finishCacheRead = Promise.withResolvers<void>();
        /** Whether the other browser's next read of the preferences waits. */
        let delaysRead = false;
        let failWrite = false;
        let sequence = 0;
        mkdirSync(".e2e/layout", { recursive: true });

        const open = async (page: Page, width: number) => {
          let signInAs: Account = "first";
          await page.setViewportSize({ width, height: width === 360 ? 640 : 915 });
          await playServers(page, {
            origin,
            answer: async ({ name: called, args }) => {
              const { sessionToken, ...changes } = args;
              const maybeAccount = Option.fromUndefinedOr(sessions.get(String(sessionToken)));
              let value: unknown;
              if (called === "auth:signInOptions") value = { options: { challenge: "Y2hhbGxlbmdl", rpId: "localhost" } };
              else if (called === "auth:signIn") {
                const token = `preferences-fixture-${++sequence}`;
                sessions.set(token, signInAs);
                value = { sessionToken: token };
              } else if (called === "sessions:renew") {
                value = { username: "fixture-account", sessionExpiresAt: Date.now() + 60_000 };
              } else if (called === "accounts:me") {
                value = Option.match(maybeAccount, { onNone: () => ABSENT, onSome: (username) => ({ username, createdAt: username.length, passkeys: [] }) });
              } else if (Option.isNone(maybeAccount)) {
                return refuse(DEAD_SESSION);
              } else if (called === "accounts:preferences") {
                if (delaysRead && page === other.page) {
                  cacheReadStarted.resolve();
                  await finishCacheRead.promise;
                }
                value = values[maybeAccount.value];
              } else if (called === "accounts:setPreferences") {
                if (failWrite) {
                  failWrite = false;
                  await nextFailure.promise;
                  return UNREACHABLE;
                }
                const account = maybeAccount.value;
                writes.push({ account, changes });
                values[account] = { ...values[account], ...changes };
                value = values[account];
              } else if (called === "linkedDevices:list") value = { activeWithinMs: 300_000, devices: [] };
              else if (called === "sessions:signOut") {
                sessions.delete(String(sessionToken));
                value = ABSENT;
              } else return UNREACHABLE;
              return value;
            },
          });
          await page.goto(origin);
          await page.evaluate(async () => {
            await navigator.credentials.create({
              publicKey: {
                challenge: new Uint8Array([1, 2, 3]),
                rp: { id: "localhost", name: "Fixture" },
                user: { id: new Uint8Array([4, 5, 6]), name: "test-user", displayName: "Test user" },
                pubKeyCredParams: [{ type: "public-key", alg: -7 }],
                authenticatorSelection: { residentKey: "required", userVerification: "required" },
              },
            });
          });
          return async (account: Account) => {
            signInAs = account;
            await page.getByRole("button", { name: "Sign in", exact: true }).click();
            await page.getByRole("tab", { name: "Preferences", exact: true }).click();
            await page.getByRole("radiogroup", { name: "Appearance", exact: true }).waitFor();
          };
        };

        const chosen = (page: Page, name: string) => page.getByRole("radio", { name, exact: true, checked: true }).waitFor();
        const choose = (page: Page, name: string) => page.getByRole("radio", { name, exact: true }).click();
        const comeToFront = async (page: Page) => {
          await setForeground(page, false);
          await setForeground(page, true);
        };
        const ensureSaved = async (page: Page, key: keyof Preferences, value: string) => {
          await page.waitForFunction(
            (field) =>
              Object.keys(sessionStorage).some(
                (name) => name.includes("/accounts=3Apreferences/") && window.inPage.stored(name).some((copy) => copy.includes(field)),
              ),
            `"${key}":"${value}"`,
          );
        };
        const signOut = async (page: Page) => {
          await page.getByRole("tab", { name: "Sessions", exact: true }).click();
          await page.getByRole("button", { name: "Log out", exact: true }).click();
          await page.getByRole("button", { name: "Sign in", exact: true }).waitFor();
          await page.waitForFunction(() => !Object.keys(sessionStorage).some((key) => key.startsWith("live-data/")));
          expect(await page.getByRole("radiogroup").count()).toBe(0);
        };

        const signInFirst = yield* inBrowser("prepare the first browser and its passkey", () => open(first.page, 360));
        const signInOther = yield* inBrowser("prepare a second browser context and its passkey", () => open(other.page, 412));
        try {
          yield* inBrowser("set all three preferences in the first browser", async () => {
            await signInFirst("first");
            await choose(first.page, "Dark");
            await choose(first.page, "Paper");
            await choose(first.page, "Boxed");
            await ensureSaved(first.page, "tabStyle", "boxed");
            expect(values.first).toEqual({ appearance: "dark", theme: "paper", tabStyle: "boxed" });
            await first.page.screenshot({ path: ".e2e/layout/account-preferences-360.png" });
            await first.page.getByRole("radio", { name: "Bold", exact: true }).scrollIntoViewIfNeeded();
            await first.page.screenshot({ path: ".e2e/layout/account-preferences-360-end.png" });
          });
          yield* inBrowser("sign in separately and read all three preferences", async () => {
            await signInOther("first");
            for (const name of ["Dark", "Paper", "Boxed"]) await chosen(other.page, name);
            await other.page.screenshot({ path: ".e2e/layout/account-preferences-412.png" });
          });
          yield* inBrowser("open in the cached theme while the server answer is still pending", async () => {
            delaysRead = true;
            await other.page.reload();
            await cacheReadStarted.promise;
            for (const name of ["Dark", "Paper", "Boxed"]) await chosen(other.page, name);
            delaysRead = false;
            finishCacheRead.resolve();
          });
          yield* inBrowser("show an optimistic choice, then restore the saved one after a failed write", async () => {
            failWrite = true;
            await choose(other.page, "Light");
            await chosen(other.page, "Light");
            nextFailure.resolve();
            await chosen(other.page, "Dark");
            await other.page.getByText("Preferences not saved", { exact: true }).waitFor();
            expect(values.first).toMatchObject({ appearance: "dark" });
          });
          yield* inBrowser("show a change from the other device on return to the foreground", async () => {
            await choose(other.page, "Light");
            await ensureSaved(other.page, "appearance", "light");
            await comeToFront(first.page);
            await chosen(first.page, "Light");
          });
          yield* inBrowser("clear the first account's cache on sign-out and open a different account", async () => {
            await first.page.emulateMedia({ colorScheme: "dark" });
            await signOut(first.page);
            expect(await readSaved(first.page)).toEqual([]);
            await first.page.screenshot({ path: ".e2e/layout/account-signed-out-360-dark.png" });
            await signInFirst("second");
            for (const name of ["System", "Ink", "Flat"]) await chosen(first.page, name);
            expect(values.second).toEqual({});
          });
          yield* inBrowser("clear preferences after a session ends while the app stays open", async () => {
            expect(sessions.delete(Option.getOrThrow(await getStored(other.page, "jive.session.token")))).toBe(true);
            await comeToFront(other.page);
            await other.page.getByRole("button", { name: "Sign in", exact: true }).waitFor();
            await other.page.waitForFunction(() => !Object.keys(sessionStorage).some((key) => key.startsWith("live-data/")));
            await other.page.screenshot({ path: ".e2e/layout/account-signed-out-412-light.png" });
          });
          yield* inBrowser("migrate only unset fields and delete the legacy keys for good", async () => {
            await signOut(first.page);
            await first.page.evaluate((keys) => {
              localStorage.setItem(keys.appearance, "dark");
              localStorage.setItem(keys.theme, "terminal");
              localStorage.setItem(keys.tabStyle, "boxed");
            }, LEGACY_KEYS);
            await signInFirst("legacy");
            for (const name of ["Dark", "Paper", "Boxed"]) await chosen(first.page, name);
            expect(values.legacy).toEqual({ appearance: "dark", theme: "paper", tabStyle: "boxed" });
            expect(await first.page.evaluate((keys) => Object.values(keys).filter((key) => key in localStorage), LEGACY_KEYS)).toEqual([]);
            await first.page.reload();
            await chosen(first.page, "Boxed");
            await comeToFront(first.page);
            await ensureSaved(first.page, "appearance", "dark");
            expect(writes.filter(({ account }) => account === "legacy")).toEqual([{ account: "legacy", changes: { appearance: "dark", tabStyle: "boxed" } }]);
          });
        } finally {
          nextFailure.resolve();
          finishCacheRead.resolve();
        }
        expect([...first.pageErrors, ...other.pageErrors]).toEqual([]);
      }),
    ),
  );
}, 60_000);
