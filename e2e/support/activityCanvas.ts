import { expect } from "bun:test";
import type { CDPSession, Locator } from "playwright";

export const viewportOf = (canvas: Locator) => canvas.evaluate(element => {
  const flow = element.querySelector(".stage > .flow:not(.measuring)");
  if (!(flow instanceof HTMLElement)) throw new Error("The workflow has no visible layout");
  const frame = element.getBoundingClientRect();
  const content = flow.parentElement!.getBoundingClientRect();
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

export async function panTo(target: Locator) {
  await target.waitFor();
  const measure = () => target.evaluate((element, description) => {
    if (!element.isConnected) return;
    const canvas = element.closest(".canvas");
    if (!canvas) throw new Error("Gesture target is outside the workflow: " + description);
    canvas.scrollIntoView({ block: "center", inline: "center" });
    const frame = canvas.getBoundingClientRect();
    const bounds = element.getBoundingClientRect();
    return {
      frame: { x: frame.x, y: frame.y, width: frame.width, height: frame.height },
      dx: frame.left + frame.width / 2 - bounds.left - bounds.width / 2,
      dy: frame.top + frame.height / 2 - bounds.top - bounds.height / 2,
    };
  }, target.toString());
  // A flow can be replaced between Playwright resolving the locator and the browser reading it.
  const movement = await measure() ?? await measure();
  if (!movement) throw new Error("Workflow target detached during measurement: " + target);
  if (Math.hypot(movement.dx, movement.dy) >= 5) await panBy({ target, ...movement });
}

export async function clickInDiagram(target: Locator) {
  await panTo(target);
  await target.click();
}

/** Compare the transformed SVG endpoints to the actual card peaks and outlet tips, even on wrapped labels. */
export async function checkOutcomes(flow: Locator) {
  const layout = await flow.evaluate(root => {
    const wires = Array.from(root.querySelectorAll<SVGPathElement>(".wires > path"));
    const labels = new Map(Array.from(root.querySelectorAll<HTMLElement>(".count[data-edge]"),
      queue => [queue.dataset.edge, queue.querySelector(":scope > .guard")?.textContent] as const));
    const cards = Array.from(root.querySelectorAll<HTMLElement>(".activity[data-step]"));
    const failures: string[] = [];
    for (const card of cards) {
      const node = "node:" + card.dataset.step;
      const incoming = wires.filter(path => path.dataset.to === node);
      const outgoing = wires.filter(path => path.dataset.from === node);
      const outline = card.querySelector<SVGPathElement>(":scope > .task-outline > path")!;
      const bounds = outline.getBoundingClientRect();
      const [peak] = incoming;
      const end = peak?.getPointAtLength(peak.getTotalLength()).matrixTransform(peak.getScreenCTM()!);
      if (incoming.length !== 1 || !end || Math.hypot(end.x - (bounds.left + bounds.width / 2), end.y - bounds.top) > 1) {
        failures.push(node + " intake");
      }
      const body = card.getBoundingClientRect();
      const comment = card.querySelector(":scope > button.comment")!.getBoundingClientRect();
      const outlets = card.querySelectorAll<HTMLButtonElement>(":scope > .outcomes > button.outcome[data-outcome]");
      if (!outlets.length || outlets.length !== outgoing.length) failures.push(node + " outlet count");
      let lastRight = comment.right;
      for (const outlet of Array.from(outlets)) {
        const id = outlet.dataset.outcome!;
        const label = outlet.getBoundingClientRect();
        const tip = outlet.querySelector("svg")!.getBoundingClientRect();
        const matches = outgoing.filter(path => path.dataset.to === "line:" + id);
        const [wire] = matches;
        const start = wire?.getPointAtLength(0).matrixTransform(wire.getScreenCTM()!);
        if (matches.length !== 1 || !start || Math.hypot(start.x - (tip.left + tip.width / 2), start.y - tip.bottom) > 1) {
          failures.push(id + " wire");
        }
        if (!outlet.textContent?.trim() || labels.get(id) !== outlet.textContent) failures.push(id + " label");
        if (label.left < lastRight || label.right > body.right || label.top >= body.bottom || label.bottom <= body.bottom) {
          failures.push(id + " position");
        }
        lastRight = label.right;
      }
    }
    return {
      tasks: cards.length, failures,
      arrows: wires.filter(wire => {
        const style = getComputedStyle(wire);
        return style.markerStart !== "none" || style.markerMid !== "none" || style.markerEnd !== "none";
      }).length,
      decisions: wires.filter(wire => [wire.dataset.from, wire.dataset.to].some(key => key?.startsWith("decision:"))).length,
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
  const paint = () => card.evaluate(node => {
    const root = node.closest(".flow")!;
    const [chosen, sibling] = Array.from(node.querySelectorAll<HTMLElement>(".outcome"));
    const wire = Array.from(root.querySelectorAll<SVGPathElement>(".wires > path"))
      .find(path => path.dataset.to === "line:" + chosen!.dataset.outcome)!;
    const outline = node.querySelector(".task-outline > path")!;
    const tip = chosen!.querySelector("path")!;
    const other = sibling!.querySelector("path")!;
    const control = node.querySelector(":scope > button.comment")!;
    const stroke = (element: Element) => getComputedStyle(element).stroke;
    const border = (element: Element) => getComputedStyle(element).borderTopColor;
    return {
      light: !!root.closest(".editor.light"),
      widths: [wire, outline, tip, other].map(element => getComputedStyle(element).strokeWidth)
        .concat([chosen!, sibling!, control].map(element => getComputedStyle(element).borderTopWidth)),
      line: stroke(wire), outline: stroke(outline), tip: stroke(tip), sibling: stroke(other),
      upper: getComputedStyle(sibling!, "::before").borderTopColor, comment: border(control),
      traced: Array.from(node.querySelectorAll(".outcome.traced"), button => button.textContent),
    };
  });
  const idle = await paint();
  expect(idle.light).toBe(scheme === "light");
  expect(new Set(idle.widths)).toEqual(new Set(["1px"]));
  expect([idle.tip, idle.sibling, idle.outline, idle.comment]).toEqual(Array(4).fill(idle.line));
  await outlet.hover();
  const hover = await paint();
  expect(hover.widths).toEqual(idle.widths);
  expect(hover.line).not.toBe(idle.line);
  expect([hover.tip, hover.upper, hover.outline, hover.comment]).toEqual(Array(4).fill(hover.line));
  expect(hover.sibling).toBe(idle.sibling);
  expect(hover.traced).toEqual(await outlet.allTextContents());
  await card.page().mouse.move(0, 0);
  await outlet.press("Tab");
  await card.page().keyboard.press("Shift+Tab");
  expect(await outlet.evaluate(button => button.matches(":focus-visible"))).toBe(true);
  expect(await paint()).toEqual(hover);
  await card.locator(":scope > .comment").focus();
  expect((await paint()).traced).toEqual([]);
}

export async function traceCrossing(canvas: Locator) {
  const wires = canvas.locator(".flow:not(.measuring) > .wires");
  const crossing = await wires.evaluate(svg => {
    const frame = svg.closest(".canvas")!;
    frame.scrollIntoView({ block: "center" });
    const bounds = frame.getBoundingClientRect();
    const paths = Array.from(svg.querySelectorAll<SVGPathElement>(":scope > path[data-from][data-to]"));
    const arcs = paths.flatMap(path => Array.from(path.getAttribute("d")!.matchAll(
      /A([\d.]+) ([\d.]+) 0 0 ([01]) ([-\d.]+) ([-\d.]+)/g,
    ), arc => ({ path, arc })));
    const radii = new Set(arcs.flatMap(({ arc }) => [Number(arc[1]), Number(arc[2])]));
    if (arcs.length < 2 || radii.size !== 1 || !arcs.every(({ arc }) => Number(arc[1]) > 0)) {
      throw new Error("Expected several equal circular jumps, got " + JSON.stringify([...radii]));
    }
    // Use a through stroke with room to approach and leave on either side of the gap.
    for (const { path, arc } of arcs) {
      const radius = Number(arc[1]);
      const direction = arc[3] === "1" ? 1 : -1;
      const x = Number(arc[4]);
      const y = Number(arc[5]) - direction * radius;
      const apex = new DOMPoint(x + radius, y);
      const point = apex.matrixTransform(path.getScreenCTM()!);
      // Sample both sides of the gap on the same horizontal stroke.
      const left = { x: apex.x - radius * 1.1, y };
      const right = { x: apex.x + radius * 1.1, y };
      const across = paths.find(other => other !== path && !other.isPointInStroke(apex) &&
        other.isPointInStroke(left) && other.isPointInStroke(right));
      if (!across) continue;
      const endpoints = (line: SVGPathElement) => ({ from: line.getAttribute("data-from"), to: line.getAttribute("data-to") });
      return {
        routes: [
          { line: endpoints(across), start: left, end: right },
          { line: endpoints(path), start: { x, y: y - direction * radius }, end: { x, y: y + direction * radius } },
        ],
        apex: { x: apex.x, y: apex.y },
        rightFacing: radius === Number(arc[2]) && path.isPointInStroke(apex) && !path.isPointInStroke(new DOMPoint(x - radius, y)),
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
    const points = await wires.evaluate((svg, positions) => {
      if (!(svg instanceof SVGSVGElement)) throw new Error("Missing workflow wires");
      const matrix = svg.getScreenCTM()!;
      return positions.map(point => {
        const position = new DOMPoint(point.x, point.y).matrixTransform(matrix);
        return { x: position.x, y: position.y };
      });
    }, [start, crossing.apex, end]);
    for (const point of points) {
      await mouse.move(point.x, point.y);
      expect(await wires.locator(".traced[data-from][data-to]").evaluateAll(paths => paths.map(path => ({
        from: path.getAttribute("data-from"), to: path.getAttribute("data-to"),
      })))).toContainEqual(line);
    }
  }
}

async function centerOf(target: Locator) {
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

export async function checkEntry(canvas: Locator) {
  // A snapshot or updated comment count replaces the flow. Read both boxes from the persistent canvas.
  await canvas.locator(".flow.measuring").waitFor({ state: "detached" });
  const start = await canvas.evaluate(element => {
    const frame = element.getBoundingClientRect();
    const dot = element.querySelector(".stage > .flow:not([inert]) .start");
    if (!dot) throw new Error("Missing workflow entry after layout");
    const bounds = dot.getBoundingClientRect();
    return {
      offset: bounds.left + bounds.width / 2 - frame.left - frame.width / 2,
      visible: bounds.top >= frame.top && bounds.bottom <= frame.bottom,
    };
  });
  expect(Math.abs(start.offset)).toBeLessThan(1);
  expect(start.visible).toBe(true);
}

const canvasFrame = (canvas: Locator) => canvas.evaluate(element => {
  const { x, y, width, height } = element.getBoundingClientRect();
  return { x, y, width, height };
});

export async function checkFreePan(canvas: Locator) {
  await canvas.evaluate(element => element.scrollIntoView({ block: "center" }));
  const initial = await viewportOf(canvas);
  const extent = await canvas.evaluate(element => {
    const frame = element.getBoundingClientRect();
    const flow = element.querySelector(".flow:not(.measuring)")!.getBoundingClientRect();
    return { width: frame.width, height: frame.height, right: flow.right - frame.left, bottom: flow.bottom - frame.top };
  });
  for (const movement of [
    { dx: extent.width - initial.left + 32, dy: extent.height - initial.top + 32 },
    { dx: -extent.right - 32, dy: -extent.bottom - 32 },
  ]) {
    await panBy({ target: canvas, frame: await canvasFrame(canvas), ...movement });
    expect(await canvas.evaluate(element => {
      const frame = element.getBoundingClientRect();
      const flow = element.querySelector(".flow:not(.measuring)")!.getBoundingClientRect();
      return (flow.right < frame.left || flow.left > frame.right) && (flow.bottom < frame.top || flow.top > frame.bottom);
    })).toBe(true);
    const blank = await viewportOf(canvas);
    const dots = () => canvas.evaluate(element => getComputedStyle(element, "::before").transform);
    const before = await dots();
    await dragUp(canvas);
    const moved = await viewportOf(canvas);
    expect(await dots()).not.toBe(before);
    expect(moved.left - blank.left).toBeCloseTo(-32, 0);
    expect(moved.top - blank.top).toBeCloseTo(-64, 0);
    expect(await canvas.evaluate(element => {
      const style = getComputedStyle(element);
      return [style.overflowX, style.overflowY].every(value => value === "clip" || value === "hidden") &&
        element.scrollLeft === 0 && element.scrollTop === 0;
    })).toBe(true);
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
  await Promise.all([first, second].map(pane => pane.locator(".flow:not(.measuring)").waitFor()));
  const initial = await viewportOf(second);
  await activity.first().getByRole("button", { name: "Zoom in" }).click();
  expect((await viewportOf(first)).scale).toBeGreaterThan(1);
  for (const target of [first, second]) {
    const before = await Promise.all([viewportOf(first), viewportOf(second)]);
    if (target === first) expect(before[1]).toEqual(initial);
    await target.evaluate(element => element.scrollIntoView({ block: "center" }));
    await dragUp(target);
    for (const [index, pane] of [first, second].entries()) {
      const after = await viewportOf(pane);
      expect(after.top - before[index]!.top).toBeCloseTo(-64, 0);
      expect(after.left - before[index]!.left).toBeCloseTo(-32, 0);
      expect(after.scale).toBe(before[index]!.scale);
    }
  }
  const other = await viewportOf(second);
  await activity.first().getByRole("button", { name: "Recenter" }).click();
  await checkEntry(first);
  expect((await viewportOf(first)).scale).toBeCloseTo(1, 2);
  expect(await viewportOf(second)).toEqual(other);
}

export async function pinchOut({ canvas, devtools }: { canvas: Locator; devtools: CDPSession }) {
  await canvas.evaluate(element => element.scrollIntoView({ block: "center" }));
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
