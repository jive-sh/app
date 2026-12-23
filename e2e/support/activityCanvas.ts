import { expect } from "bun:test";
import type { CDPSession, Locator } from "playwright";

export const viewportOf = (canvas: Locator) => canvas.evaluate(element => {
  const flow = element.querySelector(".flow:not(.measuring)");
  if (!(flow instanceof HTMLElement)) throw new Error("The workflow has no visible layout");
  return { left: element.scrollLeft, top: element.scrollTop, scale: flow.getBoundingClientRect().width / flow.offsetWidth };
});

async function centerOf(target: Locator) {
  await target.evaluate(element => element.scrollIntoView({ block: "center", inline: "center" }));
  const bounds = await target.boundingBox();
  if (!bounds) throw new Error("The gesture target is missing");
  return { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
}

export async function dragUp(target: Locator) {
  const { x, y } = await centerOf(target);
  const { mouse } = target.page();
  await mouse.move(x, y);
  await mouse.down();
  await mouse.move(x - 32, y - 64, { steps: 8 });
  await mouse.up();
}

export async function checkLinkedPanes(activity: Locator) {
  const canvases = activity.locator(".canvas");
  const first = canvases.first();
  const second = canvases.nth(1);
  await Promise.all([first, second].map(pane => pane.locator(".flow:not(.measuring)").waitFor()));
  const initial = await viewportOf(second);
  await activity.first().getByRole("button", { name: "Zoom in" }).click();
  expect((await viewportOf(first)).scale).toBeGreaterThan(1);
  for (const target of [first, second]) {
    const before = await Promise.all([viewportOf(first), viewportOf(second)]);
    if (target === first) expect(before[1]).toEqual(initial);
    await dragUp(target);
    // Browser scroll events reach the other pane on the next frame.
    await target.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    for (const [index, pane] of [first, second].entries()) {
      const after = await viewportOf(pane);
      expect(after.top - before[index]!.top).toBeCloseTo(64, 0);
      expect(after.left - before[index]!.left).toBeCloseTo(32, 0);
      expect(after.scale).toBe(before[index]!.scale);
    }
  }
  const other = await viewportOf(second);
  await activity.first().getByRole("button", { name: "Reset zoom" }).click();
  expect(await viewportOf(second)).toEqual(other);
}

export async function pinchOut({ canvas, devtools }: { canvas: Locator; devtools: CDPSession }) {
  const { x, y } = await centerOf(canvas);
  const points = (radius: number) => [{ id: 1, x: x - radius, y }, { id: 2, x: x + radius, y }];
  await devtools.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 2 });
  try {
    await devtools.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: points(40) });
    await devtools.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: points(60) });
    await devtools.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  } finally {
    await devtools.send("Emulation.setTouchEmulationEnabled", { enabled: false });
  }
  expect((await viewportOf(canvas)).scale).toBeCloseTo(1.5, 1);
  expect(await canvas.evaluate(() => window.visualViewport?.scale)).toBe(1);
}
