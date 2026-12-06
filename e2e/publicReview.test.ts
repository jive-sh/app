import { convexSiteUrl, convexUrl } from "@jive-sh/server-client";
import { expect, test } from "bun:test";
import { Effect } from "effect";
import { mkdirSync } from "node:fs";
import { inBrowser, openWebsiteInBrowser } from "./support/browser";
import { serveWebsite } from "./support/website";

/** `/review/skill-refinement` with no session and no server: today's and the proposed skill refinement, drawn and compared. */
const views = [
  { width: 390, height: 844, scheme: "light" },
  { width: 390, height: 844, scheme: "dark" },
  { width: 1280, height: 800, scheme: "light" },
] as const;

test.each(views)("public review at $width px, $scheme", async ({ width, height, scheme }) => {
  await Effect.runPromise(Effect.scoped(Effect.gen(function* () {
    const { origin } = yield* serveWebsite();
    const { page, pageErrors } = yield* openWebsiteInBrowser({
      origin, productionServerUrl: convexUrl, localServerUrl: origin, productionSiteUrl: convexSiteUrl, localSiteUrl: origin,
    });
    const folder = ".e2e/public-review";
    mkdirSync(folder, { recursive: true });
    const shot = (frame: string) => page.screenshot({ path: `${folder}/${width}-${scheme}-${frame}.png` });
    yield* inBrowser("open the review signed out", async () => {
      await page.setViewportSize({ width, height });
      await page.emulateMedia({ colorScheme: scheme });
      await page.route("**/*", async (route) => (new URL(route.request().url()).origin === origin ? route.continue() : route.abort()));
      await page.goto(origin + "/review/skill-refinement");
      await page.getByText("Skill refinement", { exact: true }).waitFor();
      await page.locator(".jive-added-tag").first().waitFor({ timeout: 30_000 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await page.waitForTimeout(800);
      await shot("proposed");
      await page.evaluate(() => {
        const judge = [...document.querySelectorAll(".djs-shape")].find((node) => (node.textContent ?? "").trim() === "Judge");
        judge?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
      const bar = page.getByRole("region", { name: "Tapped element" });
      await bar.getByText("Step: Judge", { exact: true }).waitFor();
      await shot("tapped");
      await bar.getByRole("button", { name: "Close", exact: true }).click();
      await page.getByRole("radio", { name: "Today", exact: true }).click();
      await page.locator(".jive-removed-tag").first().waitFor({ timeout: 30_000 });
      await page.waitForTimeout(800);
      await shot("today");
      if (width >= 1000) {
        await page.getByRole("radio", { name: "Side by side", exact: true }).click();
        await page.waitForTimeout(1500);
        expect(await page.locator(".jive-canvas").count()).toBe(2);
        await shot("side-by-side");
      }
      // Comment opens the element's thread on jive-sh's Workflows tab, which asks a signed-out visitor to sign in first.
      await page.evaluate(() => {
        const judge = [...document.querySelectorAll(".djs-shape")].find((node) => (node.textContent ?? "").trim() === "Judge");
        judge?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
      await page.getByRole("region", { name: "Tapped element" }).getByRole("link", { name: "Comment on Judge" }).click();
      await page.waitForURL(/\/organizations\?name=jive-sh&tab=workflows&workflow=skillRefinement&version=main&element=step%3Ajudge$/);
    });
    expect(pageErrors).toEqual([]);
  })));
}, 90_000);
