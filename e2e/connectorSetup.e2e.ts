import { convexSiteUrl, convexUrl } from "@jive-sh/server-client";
import { expect, test } from "bun:test";
import { Effect, Option } from "effect";
import { mkdirSync } from "node:fs";
import type { Page } from "playwright";
import { inBrowser, openWebsiteInBrowser } from "./support/browser";
import {
  LONGEST_NOTE,
  PERMISSION_ROWS,
  SECOND_ACCOUNT_ROW,
  SETUP_ACCOUNT_ID,
  SETUP_ACCOUNT_ROW,
  setupAccountGroups,
  VERIFY_SSH_KEYS,
} from "./support/connectorSetup";
import { playServers, UNREACHABLE } from "./support/playServers";
import { rowTextProblems } from "./support/rowText";
import { serveWebsite } from "./support/website";

const organization = "fixture-org";
const PILL = "⚠ Setup incomplete (4 of 5)";

/** The rows whose labels start with these names, and each text in them. */
async function drawnRows(page: Page, names: ReadonlyArray<string>) {
  const rows = await page.evaluate((wanted) => {
    const { all, attribute, textOf } = window.inPage;
    const edges = (element: Element) => {
      const { left, top, right, bottom } = element.getBoundingClientRect();
      return { left, top, right, bottom };
    };
    return wanted.flatMap((name) =>
      all(Element, "[aria-label]")
        .filter((row) => attribute(row, "aria-label") === name || attribute(row, "aria-label").startsWith(name + ", "))
        .slice(0, 1)
        .map((row) => ({
          name,
          bounds: edges(row),
          texts: all(Element, "*", row)
            .filter((element) => element.children.length === 0 && textOf(element) !== "")
            .map((element) => ({ text: textOf(element), bounds: edges(element) })),
        })),
    );
  }, names);
  return rows.map(({ texts, ...row }) => ({ ...row, texts: texts.map(({ text, bounds }) => ({ text, maybeBounds: Option.some(bounds) })) }));
}

test.each([360, 412].flatMap((width) => (["light", "dark"] as const).map((scheme) => ({ width, scheme }))))(
  "an account starts with its labeled setup, and its permissions hold their text, at $width px in $scheme",
  async ({ width, scheme }) => {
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
          mkdirSync(".e2e/layout", { recursive: true });
          const capture = async (state: string) => {
            expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
            await page.screenshot({ path: `.e2e/layout/connector-setup-${width}-${scheme}-${state}.png` });
          };
          const button = (name: string) => page.getByRole("button", { name, exact: true });
          const topOf = (text: string) => page.getByText(text, { exact: true }).evaluate((element) => element.getBoundingClientRect().top);
          let completed = false;

          yield* inBrowser("open the account", async () => {
            await page.setViewportSize({ width, height: 915 });
            await page.emulateMedia({ colorScheme: scheme });
            await playServers(page, {
              origin,
              answer: ({ name: called }) => {
                switch (called) {
                  case "sessions:renew":
                    return { username: "fixture-user", sessionExpiresAt: Date.now() + 60_000 };
                  case "accounts:me":
                    return { username: "fixture-user", createdAt: 0, passkeys: [] };
                  case "accounts:preferences":
                    return { appearance: "system", tabStyle: "flat" };
                  case "organizations:list":
                    return [{ name: organization, codeRepositories: [], convexServer: { hosting: "managed", url: convexUrl } }];
                  case "connectors:groups": {
                    const groups = setupAccountGroups(organization);
                    if (!completed) return groups;
                    return {
                      ...groups,
                      categories: groups.categories.map((cat) => ({
                        ...cat,
                        connectors: cat.connectors.map((conn) => ({
                          ...conn,
                          connections: conn.connections.map((acc) => ({
                            ...acc,
                            status: { _tag: "Connected" },
                            setup: acc.setup.map((step) => ({ ...step, completedAt: 1 })),
                          })),
                        })),
                      })),
                    };
                  }
                  case "connectors:request":
                    return { warning: "Read and update repositories." };
                  case "connectors:completeSetupStep":
                    completed = true;
                    return { status: "completed" };
                  case "packageIndex:list":
                    return [];
                  default:
                    return UNREACHABLE;
                }
              },
            });
            await page.goto(origin + "/organizations");
            await button("Sign in").waitFor();
            await page.evaluate(() => sessionStorage.setItem("jive.session.token", "connector-setup-fixture"));
            await page.reload();
            await button(`${SETUP_ACCOUNT_ROW}, Setup incomplete`).waitFor();
            await button(`${SECOND_ACCOUNT_ROW}, Connected`).waitFor();
            await capture("connectors-list");
            await button(`${SETUP_ACCOUNT_ROW}, Setup incomplete`).click();
            await button("Finish setup").waitFor();
          });

          yield* inBrowser("show Finish setup beside the Setup incomplete pill without an Edit button, then open the flat stepper", async () => {
            expect(await page.getByText(SETUP_ACCOUNT_ID, { exact: true }).count()).toBe(1);
            expect(await page.getByText(PILL, { exact: true }).count()).toBe(1);
            expect(await button("Edit").count()).toBe(0);
            expect(await topOf(PILL)).toBeLessThan(await topOf("Connection type:"));
            await capture("unfinished");
            await button("Finish setup").click();
            await page.getByText("Step 5 of 5", { exact: true }).waitFor();
            await button(VERIFY_SSH_KEYS).waitFor();
          });

          yield* inBrowser("make every permission card hold its text", async () => {
            await page.getByRole("button", { name: "Edit Permissions", exact: true }).click();
            const rows = await drawnRows(page, PERMISSION_ROWS);
            expect(rows.map(({ name }) => name)).toEqual(PERMISSION_ROWS);
            expect(rows.flatMap(({ texts }) => texts.map(({ text }) => text))).toContain(LONGEST_NOTE);
            expect(rowTextProblems({ rows, margin: 4 })).toEqual([]);
          });

          yield* inBrowser("return to View with Edit once the key is verified", async () => {
            await button("Cancel").click();
            await button("Finish setup").click();
            await button(VERIFY_SSH_KEYS).click();
            await button("Edit").waitFor();
            expect(await page.getByText(PILL, { exact: true }).count()).toBe(0);
            expect(await button("Finish setup").count()).toBe(0);
            await capture("complete");
          });
          expect(pageErrors).toEqual([]);
        }),
      ),
    );
  },
  45_000,
);
