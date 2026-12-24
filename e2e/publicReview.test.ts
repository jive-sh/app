import { convexSiteUrl, convexUrl } from "@jive-sh/server-client";
import { expect, test } from "bun:test";
import { Effect } from "effect";
import { mkdirSync } from "node:fs";
import { inBrowser, openWebsiteInBrowser } from "./support/browser";
import { checkDecision, checkEntry, checkFreePan, checkLinkedPanes, clickInDiagram, dragUp, panTo, pinchOut, traceCrossing, viewportOf } from "./support/activityCanvas";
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
    const { page, pageErrors, authenticator } = yield* openWebsiteInBrowser({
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
      const activity = page.locator(".jive-activity");
      const visible = activity.locator(".flow:not(.measuring)");
      await visible.locator(".jive-added").first().waitFor();
      await activity.getByText("Task counts and metrics unavailable", { exact: true }).waitFor();
      expect(await activity.getByRole("button", { name: /^(In progress|Finished)$/ }).count()).toBe(0);
      expect(await visible.getByText(/waiting unavailable|queued unavailable|running unavailable|not measured/i).count()).toBe(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      const canvas = activity.locator(".canvas");
      const zoom = activity.getByRole("group", { name: "Diagram zoom" });
      const reset = zoom.getByRole("button", { name: "Reset zoom" });
      const judge = visible.locator("[data-step=judge] .copy");
      const tapped = page.getByRole("region", { name: "Tapped element" });
      await zoom.scrollIntoViewIfNeeded();
      expect(await zoom.evaluate(element => {
        const bounds = element.getBoundingClientRect();
        return bounds.left >= 0 && bounds.right <= innerWidth;
      })).toBe(true);
      await shot("activity");
      const key = activity.getByRole("button", { name: "Key", exact: true });
      await key.click();
      await activity.locator("#key .route-icon > svg > polygon").waitFor();
      await activity.locator("#key").getByText("Decision", { exact: true }).waitFor();
      await key.click();
      await checkEntry(canvas);
      await checkFreePan(canvas);
      await zoom.getByRole("button", { name: "Zoom out" }).press("Enter");
      expect((await viewportOf(canvas)).scale).toBeLessThan(1);
      await reset.press("Space");
      expect(await reset.textContent()).toBe("100%");
      if (width === 390) {
        await pinchOut({ canvas, devtools: authenticator.devtools });
        await shot("pinch");
        await reset.click();
      }

      await canvas.hover();
      const pageTop = await canvas.evaluate(element => element.getBoundingClientRect().top);
      await page.mouse.wheel(0, -120);
      await page.waitForFunction(button => button.textContent !== "100%", await reset.elementHandle());
      expect((await viewportOf(canvas)).scale).toBeGreaterThan(1);
      for (const { delta, scale } of [{ delta: -2_000, scale: 4 }, { delta: 2_000, scale: 0.2 }]) {
        await page.mouse.wheel(0, delta);
        await zoom.getByText(`${scale * 100}%`, { exact: true }).waitFor();
        expect((await viewportOf(canvas)).scale).toBeCloseTo(scale, 2);
      }
      expect(await canvas.evaluate(element => element.getBoundingClientRect().top)).toBe(pageTop);
      await reset.click();
      await checkEntry(canvas);
      expect((await viewportOf(canvas)).scale).toBeCloseTo(1, 2);
      await checkDecision(visible.locator('[data-key="decision:classify"]'), 3);
      await checkDecision(visible.locator('[data-key="decision:ab"]'), 2);
      const decision = visible.locator('[data-key="decision:judge"]');
      await checkDecision(decision, 5);
      await shot("decision");
      await decision.press("Enter");
      await tapped.getByText("Decision after Judge", { exact: true }).waitFor();
      await tapped.getByRole("button", { name: "Close", exact: true }).click();
      const path = "step.judge.no winner, a round left>step.draft";
      const branch = visible.locator(`[data-edge="${path}"]`);
      await panTo(branch);
      const wire = visible.locator(`[data-from][data-to="line:${path}"]`);
      const point = await wire.evaluate(element => {
        if (!(element instanceof SVGGeometryElement)) throw new Error("Missing return path");
        const matrix = element.getScreenCTM();
        if (!matrix) throw new Error("Missing wire transform");
        const { x, y } = element.getPointAtLength(element.getTotalLength() - 12).matrixTransform(matrix);
        return { x, y };
      });
      await page.mouse.move(point.x, point.y);
      const traced = visible.locator("[data-from][data-to].traced");
      expect(await traced.evaluateAll(lines => lines.map(line => ({
        from: line.getAttribute("data-from"), to: line.getAttribute("data-to"),
      })))).toEqual(expect.arrayContaining([
        { from: "node:judge", to: "decision:judge" },
        { from: "decision:judge", to: "line:" + path },
        { from: "line:" + path, to: "merge:draft" },
        { from: "merge:draft", to: "node:draft" },
      ]));
      expect(await traced.count()).toBe(4);
      expect(await visible.locator(".traced.merge > svg > polygon").count()).toBe(1);
      await shot("traced");
      await page.mouse.move(0, 0);
      expect(await traced.count()).toBe(0);

      const failures = visible.locator('[data-from][data-to="merge:failed"]');
      const failure = visible.locator('[data-edge="step.calibrate.failed>end.failed"]');
      await panTo(failure);
      await failure.hover();
      expect(await failures.count()).toBeGreaterThan(1);
      expect(await visible.locator('.traced[data-from="line:step.calibrate.failed>end.failed"][data-to="merge:failed"]').count()).toBe(1);
      expect(await visible.locator('.traced[data-from="merge:failed"][data-to="node:failed"]').count()).toBe(1);
      const merge = visible.locator(".traced.merge > svg > polygon");
      expect(await merge.evaluate(shape => {
        if (!(shape instanceof SVGPolygonElement)) throw new Error("Missing merge shape");
        const points = Array.from(shape.points);
        const top = Math.min(...points.map(point => point.y));
        return points.filter(point => point.y === top).length;
      })).toBe(await failures.count());
      await panTo(visible.locator('[data-key="end:failed"] .end'));
      await shot("merged-ending");
      await traceCrossing(canvas);
      await shot("crossing");
      await reset.click();

      const draft = visible.locator("[data-step=draft] .copy");
      const annotation = visible.getByRole("button", { name: /draft · 0 comments/i });
      for (const target of [judge, draft, annotation]) {
        await panTo(target);
        const before = await viewportOf(canvas);
        await dragUp(target);
        expect((await viewportOf(canvas)).top - before.top).toBeCloseTo(-64, 0);
        expect(await tapped.count()).toBe(0);
        expect(await page.getByRole("navigation", { name: "Workflows shown" }).count()).toBe(0);
      }
      await clickInDiagram(annotation);
      await tapped.getByText("Step: Draft", { exact: true }).waitFor();
      await tapped.getByRole("button", { name: "Close", exact: true }).click();
      await clickInDiagram(judge);
      await tapped.getByText("Step: Judge", { exact: true }).waitFor();
      expect(await judge.getAttribute("aria-pressed")).toBe("true");
      await page.locator(".jive-panel").getByText(/Can use: nothing/).waitFor();
      await tapped.getByRole("button", { name: "Close", exact: true }).click();
      await clickInDiagram(draft);
      await page.getByRole("navigation", { name: "Workflows shown" }).getByText(/New workflow/).waitFor();
      await clickInDiagram(visible.locator("[data-step=write] .copy"));
      await tapped.getByText("Step: Write", { exact: true }).waitFor();
      await tapped.getByRole("button", { name: "Close", exact: true }).click();
      await page.getByRole("button", { name: "Back to Skill refinement" }).click();
      expect(await visible.locator(".jive-added").first().evaluate(element => getComputedStyle(element).outlineStyle)).toBe("dashed");
      await page.getByRole("radio", { name: "Today", exact: true }).click();
      expect(await visible.locator(".jive-removed").first().evaluate(element => getComputedStyle(element).outlineStyle)).toBe("dotted");
      if (width >= 1000) {
        await page.getByRole("radio", { name: "Side by side", exact: true }).click();
        await checkLinkedPanes(activity);
        await shot("activity-side-by-side");
      }
      await clickInDiagram(judge.first());
      await tapped.getByRole("link", { name: /Comment on Judge/i }).click();
      await page.waitForURL(/\/organizations\?name=jive-sh&tab=workflows&workflow=skillRefinement&version=main&element=step%3Ajudge$/);
    });
    expect(pageErrors).toEqual([]);
  })));
}, 90_000);
