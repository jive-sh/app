import { convexSiteUrl, convexUrl } from "@jive-sh/server-client";
import { expect, test } from "bun:test";
import { Array as Arr, Effect, Option } from "effect";
import { mkdirSync } from "node:fs";
import { inBrowser, openWebsiteInBrowser } from "./support/browser";
import { playServers, refuse, UNREACHABLE } from "./support/playServers";
import { serveWebsite } from "./support/website";

const pkg = (slug: string) => ({
  name: `jive-agentic-workflow-${slug}`,
  npmUrl: `https://www.npmjs.com/package/jive-agentic-workflow-${slug}`,
});
const one = pkg("assign-feedback");
const many = [one, pkg("build-package"), pkg("check-branches"), pkg("collect-docs"), pkg("generate-report"), pkg("write-release")];
const long = pkg("annotate-" + "workflow-package-name-".repeat(6) + "long");
const matrix = [360, 412].flatMap((width) =>
  (["flat", "boxed"] as const).flatMap((style) => (["light", "dark"] as const).map((scheme) => ({ width, style, scheme }))),
);

test.each(matrix)(
  "Community on a $width px phone in $scheme with $style tabs",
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
          let catalog: Array<ReturnType<typeof pkg>> = [];
          let failed = false;
          let expired = false;
          let catalogReads = 0;
          mkdirSync(".e2e/layout", { recursive: true });
          const capture = (name: string) => page.screenshot({ path: `.e2e/layout/community-${width}-${style}-${scheme}-${name}.png` });
          const sections = page.getByRole("tablist", { name: "Sections", exact: true });
          const subsection = page.getByRole("tablist", { name: "Community", exact: true });
          const rows = page.getByRole("group");

          yield* inBrowser("use the fixture and check signed-out navigation", async () => {
            await page.setViewportSize({ width, height: width === 360 ? 640 : 915 });
            await page.emulateMedia({ colorScheme: scheme });
            await playServers(page, {
              origin,
              answer: async ({ name: called, args }) => {
                let value: unknown;
                if (called === "sessions:renew") value = { username: "workflow-fixture", sessionExpiresAt: Date.now() + 120_000 };
                else if (called === "accounts:me") value = { username: "workflow-fixture", createdAt: 0, passkeys: [] };
                else if (called === "accounts:preferences") value = { appearance: "system", tabStyle: style };
                else if (called === "linkedDevices:list") value = { activeWithinMs: 300_000, devices: [] };
                else if (called === "workflows:list") {
                  ++catalogReads;
                  expect(args).toEqual({ sessionToken: "workflow-fixture-token" });
                  if (failed) return UNREACHABLE;
                  if (expired) {
                    const reason = "The session token opens no live session. Sign in again.";
                    return refuse(reason);
                  }
                  value = catalog;
                } else return UNREACHABLE;
                return value;
              },
            });
            await page.goto(origin + "/community");
            await page.getByRole("button", { name: "Sign in", exact: true }).waitFor();
            expect(await sections.count()).toBe(0);
            expect(catalogReads).toBe(0);
            await capture("signed-out");
            await page.evaluate(() => sessionStorage.setItem("jive.session.token", "workflow-fixture-token"));
            await page.goto(origin);
            await sections.getByRole("tab", { name: "Community", exact: true }).click();
            await page.waitForURL(origin + "/community");
            await page.getByText("No workflows", { exact: true }).waitFor();
            await capture("empty");
            expect(await sections.getByRole("tab").evaluateAll((tabs) => tabs.map((tab) => window.inPage.attribute(tab, "aria-label")))).toEqual([
              "Account",
              "Organizations",
              "Community",
            ]);
            expect(await subsection.getByRole("tab").evaluateAll((tabs) => tabs.map((tab) => window.inPage.attribute(tab, "aria-label")))).toEqual([
              "Workflows",
              "Feedback",
            ]);
            expect(await page.getByRole("heading").count()).toBe(0);
            expect(
              await sections.getByRole("tab").evaluateAll((tabs) =>
                tabs.every((tab) => {
                  const label = window.inPage.pick(Element, "span", tab);
                  return label.scrollWidth <= label.clientWidth + 1;
                }),
              ),
            ).toBe(true);
          });

          yield* inBrowser("render each catalog state", async () => {
            for (const { name, workflows } of [
              { name: "one", workflows: [one] },
              { name: "many", workflows: many },
              { name: "long", workflows: [long] },
            ]) {
              catalog = workflows;
              await page.reload();
              await page.getByRole("link", { name: Option.getOrThrow(Arr.head(workflows)).name, exact: true }).waitFor();
              expect(await rows.evaluateAll((elements) => elements.map((element) => window.inPage.attribute(element, "aria-label")))).toEqual(
                workflows.map(({ name }) => name),
              );
              expect(await rows.evaluateAll((elements) => elements.map((element) => element.textContent))).toEqual(workflows.map(({ name }) => name));
              expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
              expect(await rows.getByRole("link").count()).toBe(workflows.length);
              if (name === "long")
                expect(await page.getByText(long.name, { exact: true }).evaluate((label) => label.scrollWidth <= label.clientWidth)).toBe(true);
              await capture(name);
            }
            failed = true;
            await page.evaluate(() => {
              for (const key of Object.keys(sessionStorage)) if (key.includes("workflows=3Alist")) sessionStorage.removeItem(key);
            });
            await page.reload();
            await page
              .getByText("Couldn’t load community workflows. Couldn’t reach Jive’s server. Check your internet connection and try again.", { exact: true })
              .waitFor();
            expect(await rows.count()).toBe(0);
            await capture("failed");
          });

          if (width === 360 && style === "flat" && scheme === "light") {
            yield* inBrowser("open npm from the row and handle an ended session", async () => {
              failed = false;
              catalog = [one];
              await page.context().route(one.npmUrl, (route) => route.fulfill({ body: "npm fixture" }));
              await page.reload();
              const newTab = page.context().waitForEvent("page");
              await page.getByRole("link", { name: one.name, exact: true }).click();
              const opened = await newTab;
              await opened.waitForURL(one.npmUrl);
              await opened.close();
              expired = true;
              await page.reload();
              await page.getByRole("button", { name: "Sign in", exact: true }).waitFor();
              await page.waitForFunction(() => window.inPage.stored("jive.session.token").length === 0);
              expect(await rows.count()).toBe(0);
            });
          }
          expect(pageErrors).toEqual([]);
        }),
      ),
    );
  },
  45_000,
);
