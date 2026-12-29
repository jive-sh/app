import { expect, test } from "bun:test";

import { chromium, type Locator, type Page } from "playwright";
import { dragUp, panTo, viewportOf } from "./support/activityCanvas";
import { bundle } from "./support/bundle";
import { boxOf, handleOf } from "./support/read";

/** The diagram's own behaviour while its readings change: one tooltip, and updates that leave everything else alone. */
async function withDiagram({ width, height }: { readonly width: number; readonly height: number }, check: (page: Page) => Promise<void>) {
  const script = await bundle("diagramPage.ts", "esm");
  const server = Bun.serve({
    port: 0,
    hostname: "localhost",
    fetch: (request) =>
      new URL(request.url).pathname === "/diagram.js"
        ? new Response(script, { headers: { "content-type": "text/javascript" } })
        : new Response(
            '<!doctype html><meta name="viewport" content="width=device-width"><body style="margin:0"><main></main><p style="height:900px">Outside</p><script type="module" src="/diagram.js"></script>',
            { headers: { "content-type": "text/html" } },
          ),
  });
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width, height }, hasTouch: true });
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(server.url.href);
    await page.locator(".stage > .flow .copy").first().waitFor();
    await check(page);
    expect(errors).toEqual([]);
  } finally {
    await browser.close();
    await server.stop(true);
  }
}

const judge = (page: Page) => page.locator(".stage > .flow [data-step=judge]");
const frames = (page: Page) => page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));

/** Where the panel and its triangle sit against the element, in the diagram's own units. */
async function anchor(target: Locator) {
  const page = target.page();
  await frames(page);
  const hint = page.getByRole("tooltip");
  const { scale } = await viewportOf(page.locator(".canvas"));
  const panel = await hint.evaluate((node) => {
    const { left, top, right, bottom, width } = node.getBoundingClientRect();
    const triangle = getComputedStyle(node, "::after");
    return {
      left,
      top,
      right,
      bottom,
      width,
      side: window.inPage.attribute(node, "data-side"),
      pointer: parseFloat(node.style.getPropertyValue("--pointer")),
      triangle: triangle.content !== "none" && triangle.display !== "none" && getComputedStyle(node).overflow === "visible",
    };
  });
  const box = await target.evaluate((node) => {
    const { left, top, right, bottom, width, height } = node.getBoundingClientRect();
    const edge = node.matches(".model") ? window.inPage.around(node, ".model-stack").getBoundingClientRect() : { left, top, right, bottom };
    const above = node.matches(".model")
      ? window.inPage.pick(Element, ".model-group-label", window.inPage.around(node, ".badges")).getBoundingClientRect().top
      : top;
    return { left: edge.left, top: above, right: edge.right, bottom: edge.bottom, x: left + width / 2, y: top + height / 2 };
  });
  expect(panel.triangle).toBe(true);
  const beside = panel.side === "left" || panel.side === "right";
  const gap =
    panel.side === "left"
      ? box.left - panel.right
      : panel.side === "right"
        ? panel.left - box.right
        : panel.side === "above"
          ? box.top - panel.bottom
          : panel.top - box.bottom;
  expect(gap / scale).toBeCloseTo(10, 0);
  const tip = beside ? panel.top + panel.pointer * scale : panel.left + panel.pointer * scale;
  expect(Math.abs(tip - (beside ? box.y : box.x)) / scale).toBeLessThan(1);
  return {
    side: panel.side,
    width: Math.round(panel.width / scale),
    left: Math.round((panel.left - box.left) / scale),
    top: Math.round((panel.top - box.top) / scale),
  };
}

for (const size of [
  { width: 390, height: 844 },
  { width: 1280, height: 800 },
]) {
  test(
    "every tooltip is one panel that belongs to the diagram at " + size.width + " px",
    () =>
      withDiagram(size, async (page) => {
        const hint = page.getByRole("tooltip");
        const canvas = page.locator(".canvas");
        const targets = {
          kind: judge(page).locator(".kind"),
          models: judge(page).locator(".model-stack .model[data-active=true]"),
          effect: page.locator(".stage > .flow .effect").first(),
          trigger: page.locator(".stage > .flow .trigger").first(),
        };
        for (const [name, target] of Object.entries(targets)) {
          await panTo(target);
          await target.click();
          await hint.waitFor();
          const { side } = await anchor(target);
          if (name === "models" && size.width > 1000) expect(side).toBe("left");
          else expect(["above", "below"]).toContain(side);
          await page.keyboard.press("Escape");
          await hint.waitFor({ state: "hidden" });
        }

        const { models } = targets;
        await panTo(models);
        await models.click();
        const placed = await anchor(models);
        const same = async (step: string) => ({ step, ...(await anchor(models)) });
        await dragUp(canvas);
        expect(await same("pan")).toEqual({ step: "pan", ...placed });
        // A drag that starts on the panel pans too, and a tap on it leaves it open.
        await dragUp(hint);
        await panTo(hint);
        await hint.click();
        expect(await same("pan from the panel")).toEqual({ step: "pan from the panel", ...placed });
        const before = (await boxOf(hint)).width;
        for (let i = 0; i < 3; i++) await page.getByRole("button", { name: "Zoom out" }).click();
        expect((await boxOf(hint)).width / before).toBeCloseTo(1 / 1.25 ** 3, 1);
        expect(await same("zoom")).toEqual({ step: "zoom", ...placed });
        for (const name of ["Next end", "Next start", "Reset zoom", "Expand workflow", "Exit fullscreen"]) {
          await page.getByRole("button", { name }).click();
          expect(await same(name)).toEqual({ step: name, ...placed });
        }
        await page.setViewportSize({ ...size, height: size.height - 120 });
        await page.evaluate(() => window.showRunning(3));
        await judge(page).getByText("3 running", { exact: true }).waitFor();
        expect(await same("live update")).toEqual({ step: "live update", ...placed });

        // Only a tap elsewhere closes it.
        await canvas.evaluate((element) => element.scrollIntoView({ block: "center" }));
        const blank = await canvas.evaluate((element) => {
          const frame = element.getBoundingClientRect();
          const root = window.inPage.rootOf(element);
          for (let y = frame.top + 4; y < frame.bottom; y += 9)
            for (let x = frame.left + 4; x < frame.right; x += 9) {
              if (
                root
                  .elementsFromPoint(x, y)
                  .slice(0, 1)
                  .some((hit) => hit === element || hit.classList.contains("flow"))
              )
                return { x, y };
            }
          throw new Error("The canvas has no blank point");
        });
        await page.mouse.click(blank.x, blank.y);
        await hint.waitFor({ state: "hidden" });
        await panTo(models);
        await models.click();
        await page.keyboard.press("Escape");
        await hint.waitFor({ state: "hidden" });
      }),
    60_000,
  );
}

test(
  "Skill writers keeps the active chip large and marked while a different subscription is inspected",
  () =>
    withDiagram({ width: 412, height: 915 }, async (page) => {
      await page.evaluate(() => window.showSkillWriters());
      const step = judge(page);
      const stack = step.locator(".model-stack");
      const chips = stack.locator(".model");
      const hint = page.getByRole("tooltip");
      const canvas = page.locator(".canvas");
      await step.locator(".model-group-label", { hasText: "Skill writers" }).waitFor();
      await panTo(stack);
      const before = await viewportOf(canvas);
      const appearance = () =>
        chips.evaluateAll((buttons) =>
          buttons.map((button) => {
            const mark = getComputedStyle(button, "::after");
            return {
              width: button.getBoundingClientRect().width,
              active: button.matches("[data-active=true]"),
              marked: mark.content !== "none" && parseFloat(mark.width) === 8 && parseFloat(mark.top) <= 0 && parseFloat(mark.right) <= 0,
            };
          }),
        );
      const small = { width: 20, active: false, marked: false };
      const expected = [small, { width: 26, active: true, marked: true }, small, small];
      expect(await appearance()).toEqual(expected);
      for (const slot of [0, 2, 3, 1]) {
        await chips.nth(slot).tap();
        await hint.getByText("4 models", { exact: true }).waitFor();
        await frames(page);
        expect(await chips.nth(slot).evaluate((button) => button.matches("[aria-describedby=hint]"))).toBe(true);
        expect(await hint.locator(".usage-percent").allTextContents()).toEqual(slot === 0 ? ["100%", "Unknown"] : slot === 1 ? ["37.5%", "20%"] : []);
        expect(await appearance()).toEqual(expected);
        expect(await viewportOf(canvas)).toEqual(before);
      }
      await page.screenshot({ path: ".e2e/workflow-page/412-dark-skill-writers.png" });
    }),
  60_000,
);

test(
  "a pinned subscription stays on its account when identical model icons change order",
  () =>
    withDiagram({ width: 1280, height: 800 }, async (page) => {
      const models = judge(page).locator(".model-stack .model");
      const hint = page.getByRole("tooltip");
      await panTo(models.first());
      await models.first().click();
      await page.mouse.move(0, 0);
      await hint.getByText("Claude Max (First account)", { exact: true }).waitFor();
      await page.evaluate(() => window.swapAccounts());
      await judge(page).locator(".model:last-child:not([data-active])[aria-describedby=hint]").waitFor();
      expect(await hint.locator(".usage-plan").allTextContents()).toEqual(["Claude Max (First account)"]);
      await models.last().click();
      await hint.waitFor({ state: "hidden" });
    }),
  60_000,
);

test(
  "a subscription opens to the right of the leftmost chip without moving the viewport",
  () =>
    withDiagram({ width: 390, height: 844 }, async (page) => {
      const models = judge(page).locator(".model-stack .model[data-active=true]");
      const hint = page.getByRole("tooltip");
      const canvas = page.locator(".canvas");
      await panTo(models);
      const box = await boxOf(models);
      const frame = await boxOf(canvas);
      // Leave room only to the right of the icons.
      await page.mouse.move(frame.x + 200, frame.y + 20);
      await page.mouse.down();
      await page.mouse.move(frame.x + 200 - (box.x - frame.x - 12), frame.y + 20, { steps: 4 });
      await page.mouse.up();
      await frames(page);
      const before = await viewportOf(canvas);
      const icons = await boxOf(models);
      const stationary = async () => {
        await hint.waitFor();
        expect((await anchor(models)).side).toBe("right");
        expect(await viewportOf(canvas)).toEqual(before);
        expect(await boxOf(models)).toEqual(icons);
        const panel = await boxOf(hint);
        expect(panel.x + panel.width).toBeLessThanOrEqual(frame.x + frame.width);
      };
      await models.hover();
      await stationary();
      await models.click();
      await stationary();
      await page.keyboard.press("Escape");
      await hint.waitFor({ state: "hidden" });
      await page.touchscreen.tap(icons.x + icons.width / 2, icons.y + icons.height / 2);
      await stationary();
      await page.evaluate(() => window.showRunning(3));
      await judge(page).getByText("3 running", { exact: true }).waitFor();
      await stationary();
    }),
  60_000,
);

test(
  "a tap on a task partly out of view opens it without moving the diagram",
  () =>
    withDiagram({ width: 390, height: 844 }, async (page) => {
      const canvas = page.locator(".canvas");
      const task = judge(page).locator(".copy");
      await panTo(judge(page).locator(".name"));
      const frame = await boxOf(canvas);
      const box = await boxOf(task);
      await page.mouse.move(frame.x + 40, frame.y + 20);
      await page.mouse.down();
      await page.mouse.move(frame.x + 40 + frame.x + frame.width - 60 - box.x, frame.y + 20, { steps: 4 });
      await page.mouse.up();
      const before = await viewportOf(canvas);
      const shown = await boxOf(task);
      expect(shown.x + shown.width).toBeGreaterThan(frame.x + frame.width + 40);
      await page.touchscreen.tap(shown.x + 30, shown.y + shown.height / 2);
      await page.waitForFunction(() => window.opened.length > 0);
      expect(await page.evaluate(() => window.opened)).toEqual(["step:judge"]);
      expect(await viewportOf(canvas)).toEqual(before);
    }),
  60_000,
);

test(
  "an open tooltip stays in place when fullscreen widens the diagram",
  () =>
    withDiagram({ width: 412, height: 844 }, async (page) => {
      // The app leaves a strip on each side of the diagram, so its lanes spread in fullscreen.
      await page.locator("main").evaluate((element) => {
        element.style.margin = "0 16px";
      });
      await frames(page);
      const models = judge(page).locator(".model-stack .model[data-active=true]");
      const hint = page.getByRole("tooltip");
      const canvas = page.locator(".canvas");
      await panTo(models);
      await models.click();
      await page.waitForFunction((node) => node.getBoundingClientRect().left >= 16, await handleOf(hint));
      const place = async () => {
        await frames(page);
        const frame = await boxOf(canvas);
        const { x, y, width } = await boxOf(hint);
        return { left: Math.round(x - frame.x), top: Math.round(y - frame.y), width: Math.round(width), canvas: frame.width };
      };
      const { canvas: narrow, ...embedded } = await place();
      await page.getByRole("button", { name: "Expand workflow" }).click();
      const { canvas: wide, ...full } = await place();
      expect(wide).toBeGreaterThan(narrow + 20);
      expect(full).toEqual(embedded);
    }),
  60_000,
);

test(
  "a live snapshot changes the readings and nothing else",
  () =>
    withDiagram({ width: 1280, height: 800 }, async (page) => {
      const canvas = page.locator(".canvas");
      const count = judge(page).locator(".step-count");
      await panTo(count);
      await page.getByRole("button", { name: "Zoom in" }).click();
      // Remember the elements themselves. A redraw that looks the same would still replace them.
      const mark = () =>
        canvas.evaluate((element) => {
          for (const node of Array.from(element.querySelectorAll(".flow, .flow > *, .activity, .activity *"))) Object.assign(node, { kept: true });
        });
      const replaced = () =>
        canvas.evaluate((element) =>
          Array.from(element.querySelectorAll(".flow, .flow > .placed, .activity, .activity button, .wires"))
            .filter((node) => !("kept" in node))
            .map((node) => window.inPage.attribute(node, "class")),
        );
      await judge(page).locator(".outcome").first().click();
      const traced = await canvas.locator(".wires > .traced").count();
      expect(traced).toBeGreaterThan(0);
      await judge(page).locator(".kind").focus();
      await mark();
      const view = await viewportOf(canvas);
      await page.evaluate(() => window.showRunning(2));
      await count.getByText("2 running", { exact: true }).waitFor();
      await frames(page);
      expect(await replaced()).toEqual([]);
      expect(await viewportOf(canvas)).toEqual(view);
      expect(await canvas.locator(".wires > .traced").count()).toBe(traced);
      expect(
        await judge(page)
          .locator(".kind")
          .evaluate((node) => node.matches(":focus")),
      ).toBe(true);

      // A host can hide the page, such as while the app is in the background, and show the same diagram again.
      for (const display of ["none", "block"]) {
        await page.locator("main").evaluate((element, value) => {
          element.style.display = value;
        }, display);
        await frames(page);
      }
      expect(await replaced()).toEqual([]);
      expect(await viewportOf(canvas)).toEqual(view);

      // A press that began before the snapshot still counts, and opens the latest tasks.
      const box = await boxOf(count);
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      await page.evaluate(() => window.showRunning(3));
      await count.getByText("3 running", { exact: true }).waitFor();
      await page.mouse.up();
      const tasks = page.locator("#tasks");
      await tasks.getByText("Task 2", { exact: true }).waitFor();
      await page.evaluate(() => window.showRunning(4));
      await tasks.getByText("Task 3", { exact: true }).waitFor();
      await tasks.getByRole("button", { name: "Close task list" }).click();
      await tasks.waitFor({ state: "hidden" });

      // A longer count moves the layout. The cards move with it instead of being replaced.
      await mark();
      await page.evaluate(() => {
        window.showRunning(1_000);
        window.showComments(1_234);
      });
      await count.getByText("1,000 running").or(count.getByText("1000 running")).waitFor();
      await judge(page).locator(".comment").getByText("1234").waitFor();
      await frames(page);
      expect(await replaced()).toEqual(["wires"]);
      expect((await viewportOf(canvas)).scale).toBeCloseTo(view.scale, 2);
      await judge(page).locator(".comment").click();
      expect(await page.evaluate(() => window.opened.slice(-1))).toEqual(["step:judge"]);
    }),
  60_000,
);
