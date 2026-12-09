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
      const outline = page.locator(".jive-selected.djs-shape > .djs-outline");
      expect(await outline.evaluate((element) => {
        const style = getComputedStyle(element);
        return { visibility: style.visibility, dashes: style.strokeDasharray };
      })).toEqual({ visibility: "visible", dashes: "none" });
      await shot("tapped");
      await bar.getByRole("button", { name: "Close", exact: true }).click();
      await page.locator(".djs-shape").filter({ hasText: /^Draft$/ }).dispatchEvent("click");
      await page.getByRole("navigation", { name: "Workflows shown" }).getByText("New workflow", { exact: true }).waitFor();
      await page.locator(".djs-shape.jive-added").first().waitFor({ state: "attached" });
      expect(await page.getByText("New workflow", { exact: true }).count()).toBe(1);
      expect(await page.locator(".jive-mark-tag").count()).toBe(0);
      await shot("draft");
      await page.getByRole("button", { name: "Back to Skill refinement" }).click();
      await page.locator(".jive-added-tag").first().waitFor();
      await page.getByRole("radio", { name: "Today", exact: true }).click();
      await page.locator(".jive-removed-tag").first().waitFor({ timeout: 30_000 });
      await page.waitForTimeout(800);
      await shot("today");
      if (width >= 1000) {
        await page.getByRole("radio", { name: "Side by side", exact: true }).click();
        const viewports = page.locator(".jive-canvas svg > .viewport");
        await viewports.nth(1).waitFor();
        await page.locator(".jive-added-tag").first().waitFor();
        await page.locator(".jive-removed-tag").first().waitFor();
        const positions = () => viewports.evaluateAll((nodes) => nodes.map((node) => {
          const matrix = node instanceof SVGGraphicsElement ? node.getCTM() : null;
          if (matrix === null) throw new Error("The diagram viewport has no transform");
          return { x: matrix.e, y: matrix.f, scale: matrix.a };
        }));
        for (const side of [0, 1]) {
          const canvas = await page.locator(".jive-canvas").nth(side).boundingBox();
          if (canvas === null) throw new Error("The diagram canvas is missing");
          const before = await positions();
          await page.mouse.move(canvas.x + canvas.width / 2, canvas.y + canvas.height / 2);
          await page.mouse.down();
          await page.mouse.move(canvas.x + canvas.width / 2 + 48, canvas.y + canvas.height / 2 + 32, { steps: 4 });
          await page.mouse.up();
          const after = await positions();
          for (const [index, position] of after.entries()) {
            expect(position.x - before[index]!.x).toBeCloseTo(48, 0);
            expect(position.y - before[index]!.y).toBeCloseTo(32, 0);
            expect(position.scale).toBe(before[index]!.scale);
          }
        }
        const proposed = (await positions())[1];
        await page.getByRole("button", { name: "Fit the whole diagram" }).first().click();
        expect((await positions())[1]).toEqual(proposed);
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
