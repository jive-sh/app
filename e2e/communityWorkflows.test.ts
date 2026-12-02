import { convexSiteUrl, convexUrl } from "@jive-sh/server-client";
import { expect, test } from "bun:test";
import { Effect } from "effect";
import { mkdirSync } from "node:fs";
import { inBrowser, openWebsiteInBrowser } from "./support/browser";
import { serveWebsite } from "./support/website";

const pkg = (slug: string, description = "Runs the workflow.") => ({
  name: `@example/agentic-workflow-${slug}`,
  description,
  version: "1.2.3",
  publishedAt: 123,
  repositoryUrl: `https://github.com/example/agentic-workflow-${slug}` as string | null,
  npmUrl: `https://www.npmjs.com/package/@example/agentic-workflow-${slug}`,
});
const one = pkg("assign-feedback", "Assigns new feedback to the right team.");
const many = [one, { ...pkg("build-package"), repositoryUrl: null }, pkg("check-branches"), pkg("collect-docs"), pkg("generate-report"), pkg("write-release")];
const long = pkg("annotate-" + "workflow-package-name-".repeat(6) + "long",
  "Collects all published results, preserves the contents of each change, and prepares them for review. ".repeat(6) + "unbroken".repeat(18) + " End of description.");
const matrix = [360, 412].flatMap((width) =>
  (["flat", "boxed"] as const).flatMap((style) => (["light", "dark"] as const).map((scheme) => ({ width, style, scheme }))),
);

test.each(matrix)("Community on a $width px phone in $scheme with $style tabs", async ({ width, style, scheme }) => {
  await Effect.runPromise(Effect.scoped(Effect.gen(function* () {
    const { origin } = yield* serveWebsite();
    const { page, pageErrors } = yield* openWebsiteInBrowser({
      origin, productionServerUrl: convexUrl, localServerUrl: origin,
      productionSiteUrl: convexSiteUrl, localSiteUrl: origin,
    });
    let catalog = { collectedAt: 124 as number | null, workflows: [] as Array<ReturnType<typeof pkg>> };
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
      await page.route("**/*", async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        if (url.origin === origin) return await route.continue();
        if (url.origin !== convexUrl && url.origin !== convexSiteUrl) return await route.abort();
        const headers = { "access-control-allow-origin": origin, "access-control-allow-headers": "*" };
        if (request.method() === "OPTIONS") return await route.fulfill({ status: 204, headers });
        if (url.pathname === "/device-check-in") return await route.fulfill({ status: 200, headers, json: { status: "recorded" } });
        const body = request.postDataJSON();
        const path = body?.path?.replace(".js:", ":");
        let value: unknown;
        if (path === "sessions:renew") value = { username: "workflow-fixture", sessionExpiresAt: Date.now() + 120_000 };
        else if (path === "accounts:me") value = { username: "workflow-fixture", createdAt: 0, passkeys: [] };
        else if (path === "accounts:preferences") value = { appearance: "system", tabStyle: style };
        else if (path === "linkedDevices:list") value = { activeWithinMs: 300_000, devices: [] };
        else if (path === "workflows:list") {
          ++catalogReads;
          expect(body.args[0]).toEqual({ sessionToken: "workflow-fixture-token" });
          if (failed) return await route.abort();
          if (expired) {
            const reason = "The session token opens no live session. Sign in again.";
            return await route.fulfill({ status: 200, headers, json: { status: "error", errorData: reason, errorMessage: reason, logLines: [] } });
          }
          value = catalog;
        } else return await route.abort();
        await route.fulfill({ status: 200, headers, json: { status: "success", value, logLines: [] } });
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
      expect(await sections.getByRole("tab").evaluateAll((tabs) => tabs.map((tab) => tab.getAttribute("aria-label")))).toEqual(["Account", "Organizations", "Community"]);
      expect(await subsection.getByRole("tab").evaluateAll((tabs) => tabs.map((tab) => tab.getAttribute("aria-label")))).toEqual(["Workflows", "Feedback"]);
      expect(await page.getByRole("heading").count()).toBe(0);
      expect(await sections.getByRole("tab").evaluateAll((tabs) => tabs.every((tab) => {
        const label = tab.querySelector("span");
        return label !== null && label.scrollWidth <= label.clientWidth + 1;
      }))).toBe(true);
    });

    yield* inBrowser("render each catalog state", async () => {
      for (const { name, collectedAt, workflows, label } of [
        { name: "uncollected", collectedAt: null, workflows: [], label: "Unavailable" },
        { name: "one", collectedAt: 124, workflows: [one], label: one.name },
        { name: "many", collectedAt: 124, workflows: many, label: many[0]!.name },
        { name: "long", collectedAt: 124, workflows: [long], label: long.name },
      ]) {
        catalog = { collectedAt, workflows };
        await page.reload();
        await page.getByText(label, { exact: true }).waitFor();
        expect(await rows.evaluateAll((elements) => elements.map((element) => element.getAttribute("aria-label")))).toEqual(workflows.map(({ name }) => name));
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        if (name === "one") {
          await page.getByText(one.description, { exact: true }).waitFor();
          await page.getByText(one.version, { exact: true }).waitFor();
        }
        if (name === "many") expect(await page.getByRole("link", { name: "Repository for " + many[1]!.name, exact: true }).count()).toBe(0);
        await capture(name);
        if (name === "long") {
          const description = page.getByText(long.description, { exact: true });
          await description.waitFor();
          expect(await description.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
          const repository = page.getByRole("link", { name: "Repository for " + long.name, exact: true });
          await repository.scrollIntoViewIfNeeded();
          expect(await repository.isVisible()).toBe(true);
          await capture("long-end");
        }
      }
      failed = true;
      await page.reload();
      await page.getByText("Offline", { exact: true }).waitFor();
      expect(await rows.count()).toBe(0);
      await capture("failed");
    });

    if (width === 360 && style === "flat" && scheme === "light") {
      yield* inBrowser("open npm from the row and the repository from the second action", async () => {
        failed = false;
        catalog = { collectedAt: 124, workflows: [one] };
        await page.context().route(one.npmUrl, (route) => route.fulfill({ body: "npm fixture" }));
        const repository = one.repositoryUrl!;
        await page.context().route(repository, (route) => route.fulfill({ body: "repository fixture" }));
        await page.reload();
        for (const { label, url } of [{ label: one.name, url: one.npmUrl }, { label: "Repository for " + one.name, url: repository }]) {
          const newTab = page.context().waitForEvent("page");
          const link = page.getByRole("link", { name: label, exact: true });
          if (url === repository) {
            await link.focus();
            await link.press("Enter");
          } else await link.click();
          const opened = await newTab;
          await opened.waitForURL(url);
          await opened.close();
        }
        expired = true;
        await page.reload();
        await page.getByRole("button", { name: "Sign in", exact: true }).waitFor();
        await page.waitForFunction(() => sessionStorage.getItem("jive.session.token") === null);
        expect(await rows.count()).toBe(0);
      });
    }
    expect(pageErrors).toEqual([]);
  })));
}, 45_000);
