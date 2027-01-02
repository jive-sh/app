import { expect } from "bun:test";
import { Array as Arr, Option } from "effect";
import type { CDPSession, Locator } from "playwright";
import { boxOf, getAttribute, textOf, windowOf } from "./read";

export const viewportOf = (canvas: Locator) =>
  canvas.evaluate((element) => {
    const { around, pick } = window.inPage;
    const flow = pick(HTMLElement, ".stage > .flow:not(.measuring)", element);
    const frame = element.getBoundingClientRect();
    const content = around(flow, ".stage").getBoundingClientRect();
    return { left: content.left - frame.left, top: content.top - frame.top, scale: content.width / flow.offsetWidth };
  });

interface Movement {
  target: Locator;
  frame: { x: number; y: number; width: number; height: number };
  dx: number;
  dy: number;
}

// Start each stroke inside the visible canvas, including when the previous stroke left it empty.
async function panBy({ target, dx, dy, frame }: Movement) {
  const strokes = Math.ceil(Math.max(Math.abs(dx) / (frame.width * 0.8), Math.abs(dy) / (frame.height * 0.8)));
  const { mouse } = target.page();
  for (let i = 0; i < strokes; i++) {
    const x = frame.x + (frame.width - dx / strokes) / 2;
    const y = frame.y + (frame.height - dy / strokes) / 2;
    await mouse.move(x, y);
    await mouse.down();
    await mouse.move(x + dx / strokes, y + dy / strokes, { steps: 2 });
    await mouse.up();
  }
}

export async function panTo(target: Locator, state: "visible" | "attached" = "visible") {
  await target.waitFor({ state });
  /** Empty when the target was replaced. */
  const measure = () =>
    target.evaluate((element) => {
      if (!element.isConnected) return [];
      const canvas = window.inPage.around(element, ".canvas");
      canvas.scrollIntoView({ block: "center", inline: "center" });
      const frame = canvas.getBoundingClientRect();
      const bounds = element.getBoundingClientRect();
      return [
        {
          frame: { x: frame.x, y: frame.y, width: frame.width, height: frame.height },
          dx: frame.left + frame.width / 2 - bounds.left - bounds.width / 2,
          dy: frame.top + frame.height / 2 - bounds.top - bounds.height / 2,
        },
      ];
    });
  // A flow can be replaced between Playwright resolving the locator and the browser reading it.
  const first = await measure();
  const maybeMovement = Arr.head(first.length > 0 ? first : await measure());
  const movement = Option.getOrThrowWith(maybeMovement, () => new Error("Workflow target detached during measurement: " + target.toString()));
  if (Math.hypot(movement.dx, movement.dy) >= 5) await panBy({ target, ...movement });
}

export async function clickInDiagram(target: Locator) {
  await panTo(target);
  await target.click();
}

/** Compare the transformed SVG endpoints to the actual card peaks and outlet tips, even on wrapped labels. */
export async function checkOutcomes(flow: Locator) {
  const layout = await flow.evaluate((root) => {
    const { all, attribute, onScreen, pick, textOf } = window.inPage;
    const wires = all(SVGPathElement, ".wires > path", root);
    /** Whether one wire is drawn, and its end lies at a point of the window. */
    const meets = (drawn: ReadonlyArray<SVGPathElement>, lengthOf: (wire: SVGPathElement) => number, x: number, y: number) =>
      drawn.length === 1 &&
      drawn.every((wire) => {
        const end = onScreen(wire, wire.getPointAtLength(lengthOf(wire)));
        return Math.hypot(end.x - x, end.y - y) <= 1;
      });
    const cards = all(HTMLElement, ".activity[data-step]", root);
    const failures: string[] = [];
    for (const card of cards) {
      const node = "node:" + attribute(card, "data-step");
      const incoming = wires.filter((path) => attribute(path, "data-to") === node);
      const outgoing = wires.filter((path) => attribute(path, "data-from") === node);
      const bounds = pick(SVGPathElement, ":scope > .task-outline > path", card).getBoundingClientRect();
      if (!meets(incoming, (wire) => wire.getTotalLength(), bounds.left + bounds.width / 2, bounds.top)) failures.push(node + " intake");
      const body = card.getBoundingClientRect();
      const comment = pick(Element, ":scope > button.comment", card).getBoundingClientRect();
      const outlets = all(HTMLButtonElement, ":scope > .outcomes > button.outcome[data-outcome]", card);
      if (outlets.length === 0 || outlets.length !== outgoing.length) failures.push(node + " outlet count");
      let lastRight = comment.right;
      for (const outlet of outlets) {
        const id = attribute(outlet, "data-outcome");
        const label = outlet.getBoundingClientRect();
        const tip = pick(Element, "svg", outlet).getBoundingClientRect();
        const matches = outgoing.filter((path) => attribute(path, "data-to") === "line:" + id);
        if (!meets(matches, () => 0, tip.left + tip.width / 2, tip.bottom)) failures.push(id + " wire");
        const names = all(HTMLElement, ".count[data-edge]", root)
          .filter((queue) => attribute(queue, "data-edge") === id)
          .slice(-1)
          .flatMap((queue) => all(Element, ":scope > .guard", queue).slice(0, 1).map(textOf));
        if (textOf(outlet) === "" || !names.includes(textOf(outlet))) failures.push(id + " label");
        if (label.left < lastRight || label.right > body.right || label.top >= body.bottom || label.bottom <= body.bottom) {
          failures.push(id + " position");
        }
        lastRight = label.right;
      }
    }
    return {
      tasks: cards.length,
      failures,
      arrows: wires.filter((wire) => {
        const style = getComputedStyle(wire);
        return style.markerStart !== "none" || style.markerMid !== "none" || style.markerEnd !== "none";
      }).length,
      decisions: wires.filter((wire) => ["data-from", "data-to"].some((end) => attribute(wire, end).startsWith("decision:"))).length,
    };
  });
  expect(layout.tasks).toBeGreaterThan(0);
  expect(layout.failures).toEqual([]);
  expect(layout.arrows).toBe(0);
  expect(layout.decisions).toBe(0);
  expect(await flow.locator(".decision").count()).toBe(0);
}

/** Only the selected outlet carries the trace below the task. Its neighbour keeps a neutral tip. */
export async function checkTrace({ card, scheme }: { card: Locator; scheme: "light" | "dark" }) {
  const outlet = card.locator(".outcomes > button").first();
  await panTo(outlet);
  await card.page().mouse.move(0, 0);
  const paint = () =>
    card.evaluate((node) => {
      const { all, around, Arr, attribute, Option, pick } = window.inPage;
      const root = around(node, ".flow");
      const chosen = pick(HTMLElement, ".outcome", node);
      const sibling = pick(HTMLElement, ".outcome ~ .outcome", node);
      const wire = Option.getOrThrow(
        Arr.findFirst(all(SVGPathElement, ".wires > path", root), (path) => attribute(path, "data-to") === "line:" + attribute(chosen, "data-outcome")),
      );
      const outline = pick(Element, ".task-outline > path", node);
      const tip = pick(Element, "path", chosen);
      const other = pick(Element, "path", sibling);
      const control = pick(Element, ":scope > button.comment", node);
      const stroke = (element: Element) => getComputedStyle(element).stroke;
      const border = (element: Element) => getComputedStyle(element).borderTopColor;
      return {
        light: root.matches(".editor.light *"),
        widths: [wire, outline, tip, other]
          .map((element) => getComputedStyle(element).strokeWidth)
          .concat([chosen, sibling, control].map((element) => getComputedStyle(element).borderTopWidth)),
        line: stroke(wire),
        outline: stroke(outline),
        tip: stroke(tip),
        sibling: stroke(other),
        upper: getComputedStyle(sibling, "::before").borderTopColor,
        comment: border(control),
        traced: all(Element, ".outcome.traced", node).map((button) => button.textContent),
      };
    });
  const idle = await paint();
  expect(idle.light).toBe(scheme === "light");
  expect(new Set(idle.widths)).toEqual(new Set(["1px"]));
  expect(new Set([idle.tip, idle.sibling, idle.outline, idle.comment])).toEqual(new Set([idle.line]));
  await outlet.hover();
  const hover = await paint();
  expect(hover.widths).toEqual(idle.widths);
  expect(hover.line).not.toBe(idle.line);
  expect(new Set([hover.tip, hover.upper, hover.outline, hover.comment])).toEqual(new Set([hover.line]));
  expect(hover.sibling).toBe(idle.sibling);
  expect(hover.traced).toEqual(await outlet.allTextContents());
  await card.page().mouse.move(0, 0);
  await outlet.press("Tab");
  await card.page().keyboard.press("Shift+Tab");
  expect(await outlet.evaluate((button) => button.matches(":focus-visible"))).toBe(true);
  expect(await paint()).toEqual(hover);
  await card.locator(":scope > .comment").focus();
  expect((await paint()).traced).toEqual([]);
}

/** Where each of these wires begins and ends. */
export const endsOf = (wires: Locator) =>
  wires.evaluateAll((paths) => {
    const { attribute } = window.inPage;
    return paths.map((path) => ({ from: attribute(path, "data-from"), to: attribute(path, "data-to") }));
  });

export async function traceCrossing(canvas: Locator) {
  const wires = canvas.locator(".flow:not(.measuring) > .wires");
  const crossing = await wires.evaluate((svg) => {
    const { all, around, Arr, attribute, onScreen, Option } = window.inPage;
    const frame = around(svg, ".canvas");
    frame.scrollIntoView({ block: "center" });
    const bounds = frame.getBoundingClientRect();
    const paths = all(SVGPathElement, ":scope > path[data-from][data-to]", svg);
    /** A circular jump: its two radii, which way round it goes, and where it ends. */
    const arcs = paths.flatMap((path) =>
      Array.from(attribute(path, "d").matchAll(/A([\d.]+) ([\d.]+) 0 0 ([01]) ([-\d.]+) ([-\d.]+)/g), ([, ...parts]) => {
        const [radius = 0, height = 0, sweep = 0, endX = 0, endY = 0] = parts.map(Number);
        return { path, radius, height, direction: sweep === 1 ? 1 : -1, endX, endY };
      }),
    );
    const radii = new Set(arcs.flatMap(({ radius, height }) => [radius, height]));
    if (arcs.length < 2 || radii.size !== 1 || !arcs.every(({ radius }) => radius > 0)) {
      throw new Error("Expected several equal circular jumps, got " + JSON.stringify([...radii]));
    }
    // Use a through stroke with room to approach and leave on either side of the gap.
    for (const { path, radius, height, direction, endX: x, endY } of arcs) {
      const y = endY - direction * radius;
      const apex = new DOMPoint(x + radius, y);
      const point = onScreen(path, apex);
      // Sample both sides of the gap on the same horizontal stroke.
      const left = { x: apex.x - radius * 1.1, y };
      const right = { x: apex.x + radius * 1.1, y };
      const maybeAcross = Arr.findFirst(
        paths,
        (other) => other !== path && !other.isPointInStroke(apex) && other.isPointInStroke(left) && other.isPointInStroke(right),
      );
      if (Option.isNone(maybeAcross)) continue;
      const endpoints = (line: SVGPathElement) => ({ from: attribute(line, "data-from"), to: attribute(line, "data-to") });
      return {
        routes: [
          { line: endpoints(maybeAcross.value), start: left, end: right },
          { line: endpoints(path), start: { x, y: y - direction * radius }, end: { x, y: y + direction * radius } },
        ],
        apex: { x: apex.x, y: apex.y },
        rightFacing: radius === height && path.isPointInStroke(apex) && !path.isPointInStroke(new DOMPoint(x - radius, y)),
        dx: bounds.left + bounds.width / 2 - point.x,
        dy: bounds.top + bounds.height / 2 - point.y,
      };
    }
    throw new Error("No jump with a matching horizontal gap on the proposed Skill refinement diagram");
  });
  expect(crossing.rightFacing).toBe(true);
  await panBy({ target: canvas, frame: await canvasFrame(canvas), dx: crossing.dx, dy: crossing.dy });
  const { mouse } = canvas.page();
  const center = await centerOf(canvas);
  await mouse.move(center.x, center.y);
  await mouse.wheel(0, -2_000);
  await canvas.page().getByRole("group", { name: "Diagram zoom" }).getByText("400%", { exact: true }).waitFor();
  // Entering from each stroke must retain that route at the same screen point.
  for (const { line, start, end } of crossing.routes) {
    await mouse.move(0, 0);
    const points = await wires.evaluate(
      (svg, positions) => {
        if (!(svg instanceof SVGSVGElement)) throw new Error("Missing workflow wires");
        return positions.map((point) => {
          const { x, y } = window.inPage.onScreen(svg, point);
          return { x, y };
        });
      },
      [start, crossing.apex, end],
    );
    for (const point of points) {
      await mouse.move(point.x, point.y);
      expect(await endsOf(wires.locator(".traced[data-from][data-to]"))).toContainEqual(line);
    }
  }
}

async function centerOf(target: Locator) {
  const bounds = await boxOf(target);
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

export async function checkEntry(canvas: Locator) {
  // A snapshot can move the layout. Read both boxes from the persistent canvas once it has settled.
  await canvas.locator(".flow.measuring").waitFor({ state: "detached" });
  const entry = await canvas.evaluate((element) => {
    const { all, Arr, Option, pick } = window.inPage;
    const frame = element.getBoundingClientRect();
    const flow = pick(Element, ".stage > .flow:not([inert])", element);
    const bounds = pick(Element, ".start", flow).getBoundingClientRect();
    const offset = bounds.left + bounds.width / 2 - frame.left - frame.width / 2;
    const maybeCardBounds = Option.map(Arr.head(all(Element, ".activity", flow)), (card) => {
      const parts = [card, ...all(Element, ":scope > .badges, :scope > .comment, :scope > .step-count", card)].map((part) => part.getBoundingClientRect());
      return {
        left: parts.reduce((left, part) => Math.min(left, part.left), Infinity),
        right: parts.reduce((right, part) => Math.max(right, part.right), -Infinity),
      };
    });
    const cardFitsAtCenter = Option.match(maybeCardBounds, {
      onNone: () => true,
      onSome: ({ left, right }) => left - offset >= frame.left + 8 && right - offset <= frame.right - 8,
    });
    const cardLeftFromFrame = Option.match(maybeCardBounds, { onNone: () => 8, onSome: ({ left }) => left - frame.left });
    return {
      offset,
      cardFitsAtCenter,
      cardLeftFromFrame,
      visible: bounds.top >= frame.top && bounds.bottom <= frame.bottom,
    };
  });
  if (entry.cardFitsAtCenter) {
    expect(Math.abs(entry.offset)).toBeLessThan(1);
  } else {
    expect(entry.cardLeftFromFrame).toBeGreaterThanOrEqual(7);
  }
  expect(entry.visible).toBe(true);
}

async function checkEndpoint(activity: Locator, kind: "start" | "end", index: number) {
  const canvas = activity.locator(".canvas");
  const button = activity.getByRole("button", { name: "Next " + kind, exact: true });
  expect(await textOf(button)).toBe("");
  const percentage = activity.getByRole("button", { name: "Reset zoom" });
  await button.evaluate((element) => element.scrollIntoView({ block: "center" }));
  const before = await viewportOf(canvas);
  const zoom = await textOf(percentage);
  await button.click();
  const offset = await canvas.evaluate(
    (element, target) =>
      new Promise<{ x: number; y: number; clipped: boolean }>((resolve) => {
        const { all, Arr, Option } = window.inPage;
        const observer = new IntersectionObserver((entries) => {
          observer.disconnect();
          const { intersectionRect: visible, boundingClientRect: whole } = Option.getOrThrow(Arr.head(entries));
          // Both observers can run in one delivery. Measure after the renderer has applied its pan.
          requestAnimationFrame(() => {
            const symbol = Option.getOrThrow(Arr.get(all(Element, ".stage > .flow ." + target.kind, element), target.index)).getBoundingClientRect();
            resolve({
              x: symbol.left + symbol.width / 2 - visible.left - visible.width / 2,
              y: symbol.top + symbol.height / 2 - visible.top - visible.height / 2,
              clipped: visible.height < whole.height - 1,
            });
          });
        });
        observer.observe(element);
      }),
    { kind, index },
  );
  expect(Math.abs(offset.x)).toBeLessThan(1);
  expect(Math.abs(offset.y)).toBeLessThan(1);
  expect((await viewportOf(canvas)).scale).toBeCloseTo(before.scale, 5);
  expect(await textOf(percentage)).toBe(zoom);
  return offset.clipped;
}

/** Alternate the controls to catch a shared cursor. Visit the first symbol of each kind twice. */
export async function checkEndpoints(activity: Locator) {
  const flow = activity.locator(".stage > .flow");
  const starts = await flow.locator(".start").count();
  const ends = await flow.locator(".end").count();
  expect(starts).toBeGreaterThan(1);
  expect(ends).toBeGreaterThan(1);
  let clipped = false;
  for (let i = 0; i <= Math.max(starts, ends); i++) {
    if (i <= starts) clipped = await checkEndpoint(activity, "start", i % starts);
    if (i <= ends) await checkEndpoint(activity, "end", i % ends);
  }
  return clipped;
}

const canvasFrame = (canvas: Locator) =>
  canvas.evaluate((element) => {
    const { x, y, width, height } = element.getBoundingClientRect();
    return { x, y, width, height };
  });

export async function checkKeyOverlay(activity: Locator, shot: (name: string) => Promise<unknown>, fullscreen: boolean) {
  const key = activity.getByRole("button", { name: "Key", exact: true });
  const panel = activity.locator("#key");
  const canvas = activity.locator(".canvas");
  await key.scrollIntoViewIfNeeded();
  const frame = await canvasFrame(canvas);
  const before = await viewportOf(canvas);
  await key.click();
  await panel.locator(".outcome > svg > path").waitFor();
  await panel.getByText("Outcome", { exact: true }).waitFor();
  await panel.locator(".merge-icon polygon").waitFor();
  expect(await getAttribute(key, "aria-expanded")).toEqual(Option.some("true"));
  expect(await canvasFrame(canvas)).toEqual(frame);
  expect(await viewportOf(canvas)).toEqual(before);
  const overlay = await canvasFrame(panel);
  expect(overlay.y + overlay.height).toBeGreaterThan(frame.y);
  await shot(fullscreen ? "fullscreen-key" : "key");
  expect(
    await panel.evaluate((element) => {
      element.scrollTop = element.scrollHeight;
      return (
        element.scrollTop > 0 &&
        window.inPage.pick(Element, ":scope > :last-child", element).getBoundingClientRect().bottom <= element.getBoundingClientRect().bottom + 1
      );
    }),
  ).toBe(true);
  expect(await viewportOf(canvas)).toEqual(before);
  if (fullscreen) {
    await activity.page().keyboard.press("Escape");
    expect(await activity.locator("dialog.fullscreen[open]").count()).toBe(1);
  } else {
    await key.click();
    await panel.waitFor({ state: "hidden" });
    await key.click();
    await activity.locator(".toolbar").click({ position: { x: 4, y: 4 } });
  }
  await panel.waitFor({ state: "hidden" });
  expect(await getAttribute(key, "aria-expanded")).toEqual(Option.some("false"));
  expect(await canvasFrame(canvas)).toEqual(frame);
  expect(await viewportOf(canvas)).toEqual(before);
}

/** Keep the selected route in the full-window canvas, which only its exit button leaves. */
export async function checkFullscreen({ activity, route, shot }: { activity: Locator; route: Locator; shot: (name: string) => Promise<unknown> }) {
  const expand = activity.getByRole("button", { name: "Expand workflow", exact: true });
  const exit = activity.getByRole("button", { name: "Exit fullscreen", exact: true });
  const canvas = activity.locator(".canvas");
  const window = windowOf(activity.page());
  const settled = async () => {
    await canvas.locator(".flow.measuring").waitFor({ state: "detached" });
    await route.waitFor({ state: "attached" });
    expect(await route.evaluate((path) => path.classList.contains("traced"))).toBe(true);
    expect((await viewportOf(canvas)).scale).toBeCloseTo(1.25, 2);
  };
  await activity.getByRole("button", { name: "Zoom in" }).click();
  await expand.scrollIntoViewIfNeeded();
  const original = await canvasFrame(canvas);
  await expand.click();
  await exit.waitFor();
  await settled();
  const large = await canvasFrame(canvas);
  const control = await canvasFrame(exit);
  expect(large.width).toBeGreaterThanOrEqual(window.width - 4);
  expect(large.height).toBeGreaterThan(window.height * 0.8);
  expect(control.x + control.width).toBeGreaterThan(window.width - 36);
  expect(control.x + control.width).toBeLessThanOrEqual(window.width);
  expect(control.y).toBeGreaterThanOrEqual(0);
  expect(control.y).toBeLessThan(36);
  await canvas.press("ArrowDown");
  await checkEndpoint(activity, "end", 0);
  await checkKeyOverlay(activity, shot, true);
  await settled();
  await shot("fullscreen");
  if (window.width === 390) {
    for (const width of [320, 360, window.width]) {
      await activity.page().setViewportSize({ ...window, width });
      const controls = await activity.locator(".toolbar button:visible").evaluateAll((buttons) =>
        buttons.map((button) => {
          const { left, right, top, height } = button.getBoundingClientRect();
          return { left, right, middle: top + height / 2 };
        }),
      );
      expect(controls.length).toBe(7);
      const { middle } = Option.getOrThrow(Arr.head(controls));
      let end = 0;
      for (const rect of controls) {
        expect(rect.left).toBeGreaterThanOrEqual(end);
        expect(rect.right).toBeLessThanOrEqual(width);
        expect(Math.abs(rect.middle - middle)).toBeLessThan(1);
        end = rect.right;
      }
    }
    await settled();
  }
  await exit.click();
  await expand.waitFor();
  await settled();
  expect(await expand.evaluate((button) => button.matches(":focus"))).toBe(true);
  expect(await canvasFrame(canvas)).toEqual(original);
  await expand.click();
  await exit.waitFor();
  for (let press = 0; press < 3; press++) await activity.page().keyboard.press("Escape");
  await settled();
  expect(await activity.locator("dialog.fullscreen[open]").count()).toBe(1);
  await exit.click();
  await expand.waitFor();
  await settled();
  expect(await expand.evaluate((button) => button.matches(":focus"))).toBe(true);
  expect(await canvasFrame(canvas)).toEqual(original);
  await activity.getByRole("button", { name: "Reset zoom" }).click();
}

export async function checkFreePan(canvas: Locator) {
  await canvas.evaluate((element) => element.scrollIntoView({ block: "center" }));
  const initial = await viewportOf(canvas);
  const extent = await canvas.evaluate((element) => {
    const frame = element.getBoundingClientRect();
    const flow = window.inPage.pick(Element, ".flow:not(.measuring)", element).getBoundingClientRect();
    return { width: frame.width, height: frame.height, right: flow.right - frame.left, bottom: flow.bottom - frame.top };
  });
  for (const movement of [
    { dx: extent.width - initial.left + 32, dy: extent.height - initial.top + 32 },
    { dx: -extent.right - 32, dy: -extent.bottom - 32 },
  ]) {
    await panBy({ target: canvas, frame: await canvasFrame(canvas), ...movement });
    expect(
      await canvas.evaluate((element) => {
        const frame = element.getBoundingClientRect();
        const flow = window.inPage.pick(Element, ".flow:not(.measuring)", element).getBoundingClientRect();
        return (flow.right < frame.left || flow.left > frame.right) && (flow.bottom < frame.top || flow.top > frame.bottom);
      }),
    ).toBe(true);
    const blank = await viewportOf(canvas);
    const dots = () => canvas.evaluate((element) => getComputedStyle(element, "::before").transform);
    const before = await dots();
    await dragUp(canvas);
    const moved = await viewportOf(canvas);
    expect(await dots()).not.toBe(before);
    expect(moved.left - blank.left).toBeCloseTo(-32, 0);
    expect(moved.top - blank.top).toBeCloseTo(-64, 0);
    expect(
      await canvas.evaluate((element) => {
        const style = getComputedStyle(element);
        return (
          [style.overflowX, style.overflowY].every((value) => value === "clip" || value === "hidden") && element.scrollLeft === 0 && element.scrollTop === 0
        );
      }),
    ).toBe(true);
    await canvas.press("Home");
    expect(await viewportOf(canvas)).toEqual(initial);
    await checkEntry(canvas);
  }
  await canvas.press("ArrowLeft");
  expect((await viewportOf(canvas)).left).toBeGreaterThan(initial.left);
  await canvas.press("ArrowUp");
  expect((await viewportOf(canvas)).top).toBeGreaterThan(initial.top);
  await canvas.press("Home");
  expect(await viewportOf(canvas)).toEqual(initial);
}

export async function checkLinkedPanes(activity: Locator) {
  const canvases = activity.locator(".canvas");
  const first = canvases.first();
  const second = canvases.nth(1);
  await Promise.all([first, second].map((pane) => pane.locator(".flow:not(.measuring)").waitFor()));
  const initial = await viewportOf(second);
  await activity.first().getByRole("button", { name: "Zoom in" }).click();
  expect((await viewportOf(first)).scale).toBeGreaterThan(1);
  expect(await viewportOf(second)).toEqual(initial);
  for (const target of [first, second]) {
    const panes = [
      { pane: first, before: await viewportOf(first) },
      { pane: second, before: await viewportOf(second) },
    ];
    await target.evaluate((element) => element.scrollIntoView({ block: "center" }));
    await dragUp(target);
    for (const { pane, before } of panes) {
      const after = await viewportOf(pane);
      expect(after.top - before.top).toBeCloseTo(-64, 0);
      expect(after.left - before.left).toBeCloseTo(-32, 0);
      expect(after.scale).toBe(before.scale);
    }
  }
  const other = await viewportOf(second);
  await checkEndpoint(activity.first(), "start", 0);
  expect(await viewportOf(second)).toEqual(other);
}

/**
 * Side by side, a tap changes what the page draws around the two diagrams. Both stay the elements they were, at the same
 * pan and zoom. `answered` is what the tap shows.
 */
export async function checkTapKeepsPanes({ activity, target, answered }: { readonly activity: Locator; readonly target: Locator; readonly answered: Locator }) {
  const canvases = [activity.first(), activity.nth(1)].map((pane) => pane.locator(".canvas"));
  const flows = canvases.map((canvas) => canvas.locator(".flow:not(.measuring)"));
  const views = () => Promise.all(canvases.map((canvas) => viewportOf(canvas)));
  await activity.first().getByRole("button", { name: "Zoom in" }).click();
  await panTo(target);
  await Promise.all(
    flows.map((flow) =>
      flow.evaluate((element) => {
        Object.assign(element, { drawnBefore: true });
      }),
    ),
  );
  const before = await views();
  await target.click();
  await answered.waitFor();
  // Two frames after the page has answered, a diagram that is mounted again has replaced its elements.
  await target.page().evaluate(
    () =>
      new Promise((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(resolve));
      }),
  );
  await Promise.all(flows.map((flow) => flow.waitFor()));
  expect(await Promise.all(flows.map((flow) => flow.evaluate((element) => "drawnBefore" in element)))).toEqual([true, true]);
  expect(await views()).toEqual(before);
}

export async function pinchOut({ canvas, devtools }: { canvas: Locator; devtools: CDPSession }) {
  await canvas.evaluate((element) => element.scrollIntoView({ block: "center" }));
  const { x, y } = await centerOf(canvas);
  const points = (radius: number) => [
    { id: 1, x: x - radius, y },
    { id: 2, x: x + radius, y },
  ];
  await devtools.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 2 });
  try {
    await devtools.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: points(40) });
    await devtools.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: points(60) });
    await devtools.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  } finally {
    await devtools.send("Emulation.setTouchEmulationEnabled", { enabled: false });
  }
  expect((await viewportOf(canvas)).scale).toBeCloseTo(1.5, 1);
  expect(await canvas.evaluate(() => window.inPage.Option.getOrThrow(window.inPage.Option.fromNullOr(window.visualViewport)).scale)).toBe(1);
}
