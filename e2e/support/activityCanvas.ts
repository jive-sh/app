import { expect } from "bun:test";
import type { CDPSession, Locator } from "playwright";

export const viewportOf = (canvas: Locator) => canvas.evaluate(element => {
  const flow = element.querySelector(".stage > .flow:not(.measuring)");
  if (!(flow instanceof HTMLElement)) throw new Error("The workflow has no visible layout");
  const frame = element.getBoundingClientRect();
  const content = flow.parentElement!.getBoundingClientRect();
  return { left: content.left - frame.left, top: content.top - frame.top, scale: content.width / flow.offsetWidth };
});

interface Movement { target: Locator; dx: number; dy: number }

// Start each stroke inside the visible canvas, including when the previous stroke left it empty.
async function panBy({ target, dx, dy }: Movement) {
  const frame = await target.evaluate(element => {
    const canvas = element.closest(".canvas");
    if (!canvas) throw new Error("Missing workflow canvas");
    const { x, y, width, height } = canvas.getBoundingClientRect();
    return { x, y, width, height };
  });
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
  const movement = await target.evaluate(element => {
    const canvas = element.closest(".canvas");
    if (!canvas) throw new Error("Gesture target is outside the workflow");
    canvas.scrollIntoView({ block: "center", inline: "center" });
    const frame = canvas.getBoundingClientRect();
    const bounds = element.getBoundingClientRect();
    return {
      dx: frame.left + frame.width / 2 - bounds.left - bounds.width / 2,
      dy: frame.top + frame.height / 2 - bounds.top - bounds.height / 2,
    };
  });
  if (Math.hypot(movement.dx, movement.dy) >= 5) await panBy({ target, ...movement });
}

export async function clickInDiagram(target: Locator) {
  await panTo(target);
  await target.click();
}

/** Check the measured outline and actual SVG wire endpoints in the same screen coordinates. */
export async function checkDecision(decision: Locator, answers: number) {
  await panTo(decision);
  const result = await decision.evaluate(node => {
    const polygon = node.querySelector(".decision > svg > polygon");
    const question = node.querySelector(".question");
    const flow = node.closest(".flow");
    const key = node.getAttribute("data-key");
    if (!(polygon instanceof SVGPolygonElement) || !question || !flow || !key) throw new Error("Missing decision outline or question");
    const matrix = polygon.getScreenCTM()!;
    const points = Array.from(polygon.points, point => point.matrixTransform(matrix));
    const top = Math.min(...points.map(p => p.y));
    const bottom = Math.max(...points.map(p => p.y));
    const inputs = points.filter(point => point.y === top);
    const outputs = points.filter(point => point.y === bottom);
    const paths = Array.from(flow.querySelectorAll<SVGPathElement>(".wires > path[data-from][data-to]"));
    const incoming = paths.filter(path => path.dataset.to === key);
    const outgoing = paths.filter(path => path.dataset.from === key);
    const position = (path: SVGPathElement, offset: number) => {
      const point = path.getPointAtLength(offset).matrixTransform(path.getScreenCTM()!);
      return { x: point.x, y: point.y };
    };
    const wired = (peaks: DOMPoint[], wires: SVGPathElement[], atStart: boolean) => {
      const ends = wires.map(path => position(path, atStart ? 0 : path.getTotalLength()));
      return peaks.length === ends.length && peaks.every(peak => ends.filter(end => Math.hypot(peak.x - end.x, peak.y - end.y) < 1).length === 1);
    };
    const text = document.createRange();
    text.selectNodeContents(question);
    const lines = Array.from(text.getClientRects());
    const inside = lines.every(rect => [rect.left, rect.right].every(x => [rect.top, rect.bottom].every(y =>
      polygon.isPointInFill(new DOMPoint(x, y).matrixTransform(matrix.inverse())))));
    const annotation = node.parentElement!.querySelector(".annotation");
    const shoulders = Math.max(...points.filter(point => point.y < bottom).map(point => point.y));
    const labels = Array.from(annotation?.children ?? [], label => label.getBoundingClientRect());
    return {
      inputs: inputs.length, outputs: outputs.length, lines: lines.length, inside,
      labelsClear: labels.every(label => label.top >= text.getBoundingClientRect().bottom && label.bottom <= shoulders),
      connected: wired(inputs, incoming, false) && wired(outputs, outgoing, true),
      stem: incoming.map(path => position(path, path.getTotalLength() - 5))[0],
      branches: outgoing.map(path => ({ ...position(path, 5), label: path.dataset.to })),
      arrows: outgoing.every(path => path.hasAttribute("marker-end") && path.dataset.to?.startsWith("line:")),
    };
  });
  expect(result.inputs).toBe(1);
  expect(result.outputs).toBe(answers);
  expect(result.connected).toBe(true);
  expect(result.arrows).toBe(true);
  expect(result.inside).toBe(true);
  expect(result.labelsClear).toBe(true);
  expect(result.lines).toBeGreaterThan(0);
  const highlighted = () => decision.evaluate(node =>
    Array.from(node.closest(".flow")!.querySelectorAll<SVGPathElement>(".wires > .traced"))
      .filter(path => path.dataset.from === node.getAttribute("data-key")).map(path => path.dataset.to));
  const { mouse } = decision.page();
  for (const branch of result.branches) {
    await mouse.move(0, 0);
    await mouse.move(result.stem!.x, result.stem!.y);
    expect(await highlighted()).toHaveLength(answers);
    await mouse.move(branch.x, branch.y);
    expect(await highlighted()).toEqual([branch.label]);
    await mouse.move(result.stem!.x, result.stem!.y);
    expect(await highlighted()).toEqual([branch.label]);
  }
  await mouse.move(0, 0);
  return result.lines;
}

export async function traceCrossing(canvas: Locator) {
  const wires = canvas.locator(".flow:not(.measuring) > .wires");
  const crossing = await wires.evaluate(svg => {
    const frame = svg.closest(".canvas")!;
    frame.scrollIntoView({ block: "center" });
    const bounds = frame.getBoundingClientRect();
    const paths = Array.from(svg.querySelectorAll<SVGPathElement>(":scope > path[data-from][data-to]"));
    // Use the widest crossing so both strokes have distinct pointer targets at this viewport size.
    const arcs = paths.flatMap(path => Array.from(path.getAttribute("d")!.matchAll(
      /A([\d.]+) ([\d.]+) 0 0 ([01]) ([-\d.]+) ([-\d.]+)/g,
    ), arc => ({ path, arc })));
    const widest = arcs.sort((a, b) => Number(b.arc[1]) - Number(a.arc[1]))[0];
    if (widest) {
      const { path, arc } = widest;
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
      if (!across) throw new Error("Missing gap in the horizontal path at " + x + ", " + y);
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
    throw new Error("No crossing on the proposed Skill refinement diagram");
  });
  expect(crossing.rightFacing).toBe(true);
  await panBy({ target: canvas, dx: crossing.dx, dy: crossing.dy });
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
  const start = await canvas.locator(".flow:not(.measuring) .start").first().evaluate(dot => {
    const frame = dot.closest(".canvas")!.getBoundingClientRect();
    const bounds = dot.getBoundingClientRect();
    return {
      offset: bounds.left + bounds.width / 2 - frame.left - frame.width / 2,
      visible: bounds.top >= frame.top && bounds.bottom <= frame.bottom,
    };
  });
  expect(Math.abs(start.offset)).toBeLessThan(1);
  expect(start.visible).toBe(true);
}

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
    await panBy({ target: canvas, ...movement });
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
  await activity.first().getByRole("button", { name: "Reset zoom" }).click();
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
