import { convexSiteUrl, convexUrl } from "@jive-sh/server-client";
import { expect, test } from "bun:test";
import { Effect, Option } from "effect";
import { mkdirSync } from "node:fs";
import { inBrowser, openWebsiteInBrowser } from "./support/browser";
import {
  checkEntry,
  checkOutcomes,
  checkTrace,
  checkFreePan,
  checkFullscreen,
  checkLinkedPanes,
  checkTapKeepsPanes,
  checkEndpoints,
  endsOf,
  checkKeyOverlay,
  clickInDiagram,
  dragUp,
  panTo,
  pinchOut,
  traceCrossing,
  viewportOf,
} from "./support/activityCanvas";
import { serveWebsite } from "./support/website";
import { getPostedCall } from "./support/postedCall";
import { getAttribute, textOf } from "./support/read";

/** `/review/skill-refinement` with no session and no server: today's and the proposed skill refinement, drawn and compared. */
const views = [
  { width: 390, height: 844, scheme: "light" },
  { width: 390, height: 844, scheme: "dark" },
  { width: 1280, height: 800, scheme: "light" },
  { width: 1280, height: 800, scheme: "dark" },
] as const;

test.each(views)(
  "public review at $width px, $scheme",
  async ({ width, height, scheme }) => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const { origin } = yield* serveWebsite();
          const { page, pageErrors, authenticator } = yield* openWebsiteInBrowser({
            origin,
            productionServerUrl: convexUrl,
            localServerUrl: origin,
            productionSiteUrl: convexSiteUrl,
            localSiteUrl: origin,
          });
          const folder = ".e2e/public-review";
          mkdirSync(folder, { recursive: true });
          const shot = (frame: string) => page.screenshot({ path: `${folder}/${width}-${scheme}-${frame}.png` });
          yield* inBrowser("open the review signed out", async () => {
            await page.setViewportSize({ width, height });
            await page.emulateMedia({ colorScheme: scheme });
            const privateReads: string[] = [];
            await page.route("**/*", async (route) => {
              const request = route.request();
              const url = new URL(request.url());
              if (request.method() === "POST" && url.pathname.startsWith("/api/")) {
                const { name } = Option.getOrThrow(getPostedCall(request));
                if (/^(workflowView|workflowComments|organizations|workflows|proposals):/.test(name)) privateReads.push(name);
              }
              return url.origin === origin ? route.continue() : route.abort();
            });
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
            expect(
              await zoom.evaluate((element) => {
                const bounds = element.getBoundingClientRect();
                return bounds.left >= 0 && bounds.right <= innerWidth;
              }),
            ).toBe(true);
            await shot("activity");
            await checkKeyOverlay(activity, shot, false);
            await checkEntry(canvas);
            await checkFreePan(canvas);
            await zoom.getByRole("button", { name: "Zoom out" }).press("Enter");
            expect((await viewportOf(canvas)).scale).toBeLessThan(1);
            await canvas.press("ArrowDown");
            const clipped = await checkEndpoints(activity);
            if (width === 390) expect(clipped).toBe(true);
            await reset.press("Space");
            expect(await textOf(reset)).toBe("100%");
            if (width === 390) {
              await pinchOut({ canvas, devtools: authenticator.devtools });
              await shot("pinch");
              await reset.click();
            }

            await canvas.hover();
            const pageTop = await canvas.evaluate((element) => element.getBoundingClientRect().top);
            await page.mouse.wheel(0, -120);
            await page.waitForFunction((button) => button.textContent !== "100%", await reset.elementHandle());
            expect((await viewportOf(canvas)).scale).toBeGreaterThan(1);
            for (const { delta, scale } of [
              { delta: -2_000, scale: 4 },
              { delta: 2_000, scale: 0.2 },
            ]) {
              await page.mouse.wheel(0, delta);
              await zoom.getByText(`${scale * 100}%`, { exact: true }).waitFor();
              expect((await viewportOf(canvas)).scale).toBeCloseTo(scale, 2);
            }
            expect(await canvas.evaluate((element) => element.getBoundingClientRect().top)).toBe(pageTop);
            await reset.click();
            await checkEntry(canvas);
            expect((await viewportOf(canvas)).scale).toBeCloseTo(1, 2);
            await checkOutcomes(visible);
            expect(await textOf(visible.locator('[data-edge="event.arrives>step.calibrate"] > .guard'))).toBe("Manual trigger");
            expect(await textOf(visible.locator('[data-edge="event.retryAfterFailed>step.calibrate"] > .guard'))).toBe("Retry time changed");
            expect(await activity.locator("#model-groups, #step-assignments, .model[data-active=true]").count()).toBe(0);
            for (const { step, count } of [
              { step: "classify", count: 3 },
              { step: "ab", count: 2 },
              { step: "judge", count: 5 },
            ]) {
              expect(await visible.locator(`[data-step="${step}"] > .outcomes > button`).count()).toBe(count);
            }
            const ab = visible.locator(".activity[data-step=ab]");
            await checkTrace({ card: ab, scheme });
            await zoom.getByRole("button", { name: "Zoom in" }).click();
            await checkTrace({ card: ab, scheme });
            await checkEndpoints(activity);
            await shot("endpoint");
            await reset.click();
            await checkEntry(canvas);
            expect((await viewportOf(canvas)).scale).toBeCloseTo(1, 2);
            const path = "step.judge.no winner, a round left>step.draft";
            const outcome = visible.locator(`button[data-outcome="${path}"]`);
            const traced = visible.locator("[data-from][data-to].traced");
            const clearTrace = async () => {
              await canvas.press("Home");
              await canvas.click({ position: { x: 8, y: 6 } });
              await page.mouse.move(0, 0);
              expect(await traced.count()).toBe(0);
            };
            await panTo(outcome);
            await shot("outcomes");
            await outcome.press("Enter");
            await tapped.getByText("Line: Judge, no winner, a round left, to Draft", { exact: true }).waitFor();
            await tapped.getByRole("button", { name: "Close", exact: true }).click();
            expect(await traced.count()).toBe(3);
            await clearTrace();
            const branch = visible.locator(`[data-edge="${path}"]`);
            await panTo(branch);
            const wire = visible.locator(`[data-from][data-to="line:${path}"]`);
            const point = await wire.evaluate((element) => {
              if (!(element instanceof SVGGeometryElement)) throw new Error("Missing return path");
              // Tap midway between the two labels, outside Chromium's touch adjustment near a button.
              return window.inPage.along(element, 0.5);
            });
            await page.mouse.move(point.x, point.y);
            const tracedEnds = await endsOf(traced);
            for (const line of [
              { from: "node:judge", to: "line:" + path },
              { from: "line:" + path, to: "merge:draft" },
              { from: "merge:draft", to: "node:draft" },
            ]) {
              expect(tracedEnds).toContainEqual(line);
            }
            expect(await traced.count()).toBe(3);
            expect(await outcome.evaluate((button) => button.classList.contains("traced"))).toBe(true);
            expect(await visible.locator(".traced.merge > svg > polygon").count()).toBe(1);
            await shot("traced");
            await page.mouse.move(0, 0);
            expect(await traced.count()).toBe(0);
            await shot("before-select");
            if (width === 390) {
              const { devtools } = authenticator;
              await devtools.send("Emulation.setTouchEmulationEnabled", { enabled: true });
              try {
                await devtools.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] });
                await devtools.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
              } finally {
                await devtools.send("Emulation.setTouchEmulationEnabled", { enabled: false });
              }
            } else await page.mouse.click(point.x, point.y);
            await page.mouse.move(0, 0);
            await visible.locator(`.traced[data-to="line:${path}"]`).waitFor({ state: "attached" });
            expect(await traced.count()).toBe(3);
            expect(await tapped.count()).toBe(0);
            await shot("selected");
            await checkFullscreen({ activity, route: wire, shot });
            if (width === 390) {
              await pinchOut({ canvas, devtools: authenticator.devtools });
              await reset.click();
              expect(await traced.count()).toBe(3);
            }

            const failures = visible.locator('[data-from][data-to="merge:failed"]');
            const failure = visible.locator('[data-edge="step.calibrate.failed>end.failed"]');
            await panTo(failure);
            await failure.hover();
            expect(await failures.count()).toBeGreaterThan(1);
            expect(await visible.locator('.traced[data-from="line:step.calibrate.failed>end.failed"][data-to="merge:failed"]').count()).toBe(1);
            expect(await visible.locator('.traced[data-from="merge:failed"][data-to="node:failed"]').count()).toBe(1);
            const merge = visible.locator(".traced.merge > svg > polygon");
            expect(
              await merge.evaluate((shape) => {
                if (!(shape instanceof SVGPolygonElement)) throw new Error("Missing merge shape");
                const points = Array.from(shape.points);
                const top = Math.min(...points.map((point) => point.y));
                return points.filter((point) => point.y === top).length;
              }),
            ).toBe(await failures.count());
            await dragUp(failure);
            await page.mouse.move(0, 0);
            expect(await wire.evaluate((line) => line.classList.contains("traced"))).toBe(true);
            expect(await tapped.count()).toBe(0);
            await failure.click();
            await tapped.getByRole("button", { name: "Close", exact: true }).click();
            await page.mouse.move(0, 0);
            expect(await wire.evaluate((line) => line.classList.contains("traced"))).toBe(false);
            expect(await failure.evaluate((label) => window.inPage.around(label, ".placed").classList.contains("traced"))).toBe(true);
            await clearTrace();
            await panTo(visible.locator('[data-key="end:failed"] .end'));
            await page.mouse.move(0, 0);
            const stem = visible.locator('[data-from="merge:failed"][data-to="node:failed"]');
            const stemPaint = () =>
              stem.evaluate((line) => {
                const style = getComputedStyle(line);
                return { color: style.stroke, width: style.strokeWidth };
              });
            const idle = await stemPaint();
            const follow = async (segment: typeof stem) => {
              const point = await segment.evaluate((element) => {
                if (!(element instanceof SVGPathElement)) throw new Error("Missing merge wire");
                return window.inPage.along(element, 1 - 6 / element.getTotalLength());
              });
              await page.mouse.move(point.x, point.y);
            };
            await follow(stem);
            const highlighted = await stemPaint();
            expect(highlighted.color).not.toBe(idle.color);
            expect(highlighted.width).toBe("1px");
            expect(highlighted.width).toBe(idle.width);
            const selected = visible.locator('.wires > .traced[data-to="merge:failed"]');
            expect(await selected.count()).toBe(await failures.count());
            expect(await merge.evaluate((shape) => getComputedStyle(shape).strokeWidth)).toBe(highlighted.width);
            await shot("merged-ending");
            await follow(failures.first());
            expect(await selected.count()).toBe(1);
            const lines = await endsOf(selected);
            await follow(stem);
            expect(await endsOf(selected)).toEqual(lines);
            expect(await stemPaint()).toEqual(highlighted);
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
            expect(await getAttribute(judge, "aria-pressed")).toEqual(Option.some("true"));
            await page
              .locator(".jive-panel")
              .getByText(/Can use: nothing/)
              .waitFor();
            await tapped.getByRole("button", { name: "Close", exact: true }).click();
            await clickInDiagram(draft);
            await page
              .getByRole("navigation", { name: "Workflows shown" })
              .getByText(/New workflow/)
              .waitFor();
            await clickInDiagram(visible.locator("[data-step=write] .copy"));
            await tapped.getByText("Step: Write", { exact: true }).waitFor();
            await tapped.getByRole("button", { name: "Close", exact: true }).click();
            await page.getByRole("button", { name: "Back to Skill refinement" }).click();
            expect(
              await visible
                .locator(".jive-added")
                .first()
                .evaluate((element) => getComputedStyle(element).outlineStyle),
            ).toBe("dashed");
            await page.getByRole("radio", { name: "Today", exact: true }).click();
            expect(
              await visible
                .locator(".jive-removed")
                .first()
                .evaluate((element) => getComputedStyle(element).outlineStyle),
            ).toBe("dotted");
            if (width >= 1000) {
              await page.getByRole("radio", { name: "Side by side", exact: true }).click();
              await checkLinkedPanes(activity);
              await shot("activity-side-by-side");
              await checkTapKeepsPanes({ activity, target: activity.first().locator("[data-step=judge] .copy"), answered: tapped });
              await tapped.getByRole("button", { name: "Close", exact: true }).click();
            }
            await clickInDiagram(judge.first());
            expect(privateReads).toEqual([]);
            await tapped.getByRole("link", { name: /Comment on Judge/i }).click();
            await page.waitForURL(/\/organizations\?name=jive-sh&tab=workflows&workflow=skillRefinement&version=main&element=step%3Ajudge$/);
          });
          expect(pageErrors).toEqual([]);
        }),
      ),
    );
  },
  90_000,
);
