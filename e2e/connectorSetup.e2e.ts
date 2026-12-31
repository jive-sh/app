import { convexSiteUrl, convexUrl } from "@jive-sh/server-client";
import { expect, test } from "bun:test";
import { Effect, Option } from "effect";
import { mkdirSync } from "node:fs";
import type { Page } from "playwright";
import { inBrowser, openWebsiteInBrowser } from "./support/browser";
import { LONGEST_NOTE, PERMISSION_ROWS, SETUP_ACCOUNT, SETUP_ROWS, setupAccountGroups, VERIFY_SSH_KEYS } from "./support/connectorSetup";
import { playServers, UNREACHABLE } from "./support/playServers";
import { rowTextProblems } from "./support/rowText";
import { serveWebsite } from "./support/website";

const organization = "fixture-org";
const PILL = "⚠ Setup incomplete";
const COMPLETE = "✓ Setup complete";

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
          const step = (name: string) => page.getByRole("button", { name: new RegExp("^" + name + ", ") });
          const openSteps = () => page.getByRole("button", { name: /, (?:Done|To do)\. /, expanded: true });
          const topOf = (text: string) => page.getByText(text, { exact: true }).evaluate((element) => element.getBoundingClientRect().top);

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
                  case "connectors:groups":
                    return setupAccountGroups(organization);
                  case "connectors:request":
                    return { warning: "Read and update repositories." };
                  case "connectors:completeSetupStep":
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
            await button(`Open GitHub ${SETUP_ACCOUNT}, Setup incomplete`).click();
            await page.getByRole("heading", { name: "Setup", exact: true }).waitFor();
          });

          yield* inBrowser("name each step, with the first unfinished one open", async () => {
            expect(await page.getByText("1 of 2 steps done", { exact: true }).count()).toBe(1);
            expect(await page.getByText(PILL, { exact: true }).count()).toBe(1);
            expect(await topOf("Setup")).toBeLessThan(await topOf("Connection type:"));
            expect(await topOf(PILL)).toBeLessThan(await topOf("Sign in to GitHub"));
            await step("Sign in to GitHub").waitFor();
            expect(await openSteps().count()).toBe(1);
            expect(
              await openSteps()
                .textContent()
                .then((text) => Option.exists(Option.fromNullOr(text), (shown) => shown.includes("Add the SSH key"))),
            ).toBe(true);
            await page.getByText(`Lets ${organization} connect over SSH and sign commits as ${SETUP_ACCOUNT}.`, { exact: true }).waitFor();
            await button(VERIFY_SSH_KEYS).waitFor();
            expect(rowTextProblems({ rows: await drawnRows(page, SETUP_ROWS), margin: 4 })).toEqual([]);
            await capture("unfinished");
            await step("Add the SSH key").click();
            expect(await button(VERIFY_SSH_KEYS).count()).toBe(0);
            await step("Add the SSH key").click();
            await button(VERIFY_SSH_KEYS).waitFor();
          });

          yield* inBrowser("make every permission as tall as its text", async () => {
            await button("Edit").click();
            const rows = await drawnRows(page, PERMISSION_ROWS);
            expect(rows.map(({ name }) => name)).toEqual(PERMISSION_ROWS);
            expect(rows.flatMap(({ texts }) => texts.map(({ text }) => text))).toContain(LONGEST_NOTE);
            expect(rowTextProblems({ rows, margin: 4 })).toEqual([]);
            // No taller either: each text takes one line or two.
            for (const { bounds, texts } of rows) expect(bounds.bottom - bounds.top).toBeLessThan(30 + 34 * texts.length);
          });

          yield* inBrowser("close the section to one line once the key is verified", async () => {
            await button("Cancel").click();
            await button(VERIFY_SSH_KEYS).click();
            await page.getByText(COMPLETE, { exact: true }).waitFor();
            expect(await page.getByText(PILL, { exact: true }).count()).toBe(0);
            expect(await step("Add the SSH key").count()).toBe(0);
            await capture("complete");
            await button("Setup complete").click();
            await step("Add the SSH key").waitFor();
            await capture("complete-open");
          });
          expect(pageErrors).toEqual([]);
        }),
      ),
    );
  },
  45_000,
);
