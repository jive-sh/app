import { startFixture } from "./fixture";

const evidence = ".e2e/android-workflows/evidence/";
const app = "sh.jive.app";
const fixture = startFixture();

async function adb(...args: string[]) {
  const command = Bun.spawn(["timeout", "60", "adb", ...args], { stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, code] = await Promise.all([
    new Response(command.stdout).bytes(), new Response(command.stderr).text(), command.exited,
  ]);
  if (code !== 0) throw new Error("adb " + args.join(" ") + " exited " + code + ": " + stderr);
  return stdout;
}

const text = async (...args: string[]) => new TextDecoder().decode(await adb(...args));
const shell = (...args: string[]) => text("shell", ...args);
const capture = async (name: string) => {
  // Wait for Android to publish the accessibility tree for the new frame before taking its screenshot.
  const xml = await tree(name);
  await Bun.write(evidence + name + ".png", await adb("exec-out", "screencap", "-p"));
  return xml;
};

async function tree(name?: string) {
  // During a WebView resize uiautomator can leave the previous screen's dump untouched.
  const file = "/sdcard/workflow-fixture.xml";
  let xml = "";
  for (let attempt = 0; attempt < 3 && !xml.includes("</hierarchy>"); attempt++) {
    await shell("rm", "-f", file);
    await shell("uiautomator", "dump", file).catch(() => undefined);
    xml = await text("exec-out", "cat", file).catch(() => "");
  }
  if (name) await Bun.write(evidence + name + ".xml", xml);
  return xml;
}

function boundsOf(node: string) {
  const match = /bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/.exec(node);
  if (!match) return;
  const [left, top, right, bottom] = match.slice(1).map(Number);
  if (right! > left! && bottom! > top!) return { left: left!, top: top!, right: right!, bottom: bottom! };
}

const webViewIn = (xml: string) => boundsOf(xml.match(/<node [^>]*class="android\.webkit\.WebView"[^>]*>/)?.[0] ?? "");

type Bounds = NonNullable<ReturnType<typeof boundsOf>>;

function touchTarget({ view, width }: { view: Bounds; width: number }) {
  const pixels = (view.right - view.left) / width;
  const screenY = (y: number) => String(Math.round(view.top + y * pixels));
  const screenX = (x: number) => String(Math.round(view.left + x * pixels));
  const press = (point: { x: number; y: number }) => shell("input", "tap", screenX(point.x), screenY(point.y));
  return { pixels, screenX, screenY, press };
}

function centerOf(xml: string, label: string) {
  for (const [node] of xml.matchAll(/<node [^>]*>/g)) {
    const labels = [...node.matchAll(/(?:text|content-desc)="([^"]*)"/g)].map(([, value]) => value);
    if (!labels.some((value) => value === label || value?.startsWith(label + ", "))) continue;
    const bounds = boundsOf(node);
    if (bounds) return [Math.round((bounds.left + bounds.right) / 2), Math.round((bounds.top + bounds.bottom) / 2)];
  }
}

async function tap(label: string) {
  const deadline = Date.now() + 25000;
  while (Date.now() < deadline) {
    const xml = await tree();
    const center = centerOf(xml, label);
    const closeLauncher = label === "Organizations" && xml.includes("Pixel Launcher isn")
      ? centerOf(xml, "Close app") : undefined;
    const target = center ?? closeLauncher;
    if (target) await shell("input", "tap", ...target.map(String));
    if (center) return;
    if (closeLauncher) console.log("Dismissed the emulator's Pixel Launcher error dialog");
    await Bun.sleep(400);
  }
  throw new Error("The Android screen never showed " + label);
}

const activity = app + "/.MainActivity";
const launch = () => shell("am", "start", "-W", "-n", activity);

async function awaitOta() {
  const deadline = Date.now() + 90000;
  while (!fixture.isRunningUpdate() && Date.now() < deadline) await Bun.sleep(300);
  if (!fixture.isRunningUpdate()) throw new Error("The emulator never checked in on fixture OTA " + fixture.updateId);
}

function evaluate(socketAddress: string, expression: string): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(socketAddress);
    const timer = setTimeout(() => { socket.close(); reject(new Error("WebView DevTools did not answer")); }, 5000);
    socket.onopen = () => socket.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params: { expression, returnByValue: true } }));
    socket.onmessage = (event) => {
      const message = JSON.parse(String(event.data));
      if (message.id !== 1) return;
      clearTimeout(timer);
      socket.close();
      resolve(message.result?.result?.value);
    };
    socket.onerror = () => { clearTimeout(timer); reject(new Error("Could not connect to WebView DevTools")); };
  });
}

interface DrawnDiagram {
  url: string;
  ready: string;
  rootChildren: number;
  hostOS: string | undefined;
  width: number;
  height: number;
  bodyHeight: number;
  shapes: number;
  visibleShapes: number;
  entryVisible: boolean;
  hasRuntime: boolean;
  canvas?: { width: number; height: number; left: number; top: number; bottom: number };
  graphCenter?: { x: number; y: number };
  entry: { x: number; y: number };
  startOffset: number;
  nativeScroll: boolean;
  scale: number;
  expand?: { x: number; y: number };
  exitFullscreen?: { x: number; y: number };
  fullscreen: boolean;
  zoomIn?: { x: number; y: number };
  recenter?: { x: number; y: number };
  resetZoom?: { x: number; y: number };
  average?: { x: number; y: number };
  statistic?: string;
  light: boolean;
  grouped: boolean;
  hasPanels: boolean;
  hasOutcomes: boolean;
  inputWire?: { x: number; y: number };
  inputTraced: boolean;
  mode?: string;
  otherMode?: { x: number; y: number };
  text: string;
}
async function inspectDiagram(revealActiveModel = false): Promise<DrawnDiagram | undefined> {
  const pid = (await shell("pidof", app)).trim().split(/\s+/)[0];
  if (!pid) return;
  const endpoint = "webview_devtools_remote_" + pid;
  await adb("forward", "tcp:9222", "localabstract:" + endpoint);
  const pages = await fetch("http://127.0.0.1:9222/json", { signal: AbortSignal.timeout(3000) }).then((r) => r.json()) as Array<{ url: string; webSocketDebuggerUrl: string }>;
  const page = pages.find(({ url }) => url.startsWith("file:")) ?? pages[0];
  if (!page) return;
  return await evaluate(page.webSocketDebuggerUrl, [
    "(() => {",
    "const root = document.querySelector('.jive-activity > div')?.shadowRoot;",
    "const scroller = root?.querySelector('.canvas');",
    "const canvas = scroller?.getBoundingClientRect();",
    "const flow = scroller?.querySelector('.flow:not(.measuring)');",
    "const center = selector => { const box = root?.querySelector(selector)?.getBoundingClientRect();",
    "return box?.width && box.height ? { x: box.x + box.width / 2, y: box.y + box.height / 2 } : undefined; };",
    "const zoomIn = center('button[aria-label=\"Zoom in\"]');",
    "const expand = center('button.expand[aria-label=\"Expand workflow\"]');",
    "const exitFullscreen = center('button.exit-fullscreen[aria-label=\"Exit fullscreen\"]');",
    "const fullscreen = !!scroller?.closest('dialog.fullscreen[open]');",
    "const recenter = center('button.recenter');",
    "const resetZoom = center('button[aria-label=\"Reset zoom\"]');",
    "const average = center('button[data-stat=average]');",
    "const statistic = root?.querySelector('[data-control=stat] [aria-pressed=true]')?.textContent;",
    "const light = !!root?.querySelector('.editor.light');",
    "const panels = root?.querySelector('.canvas + .model-panels');",
    "const hasPanels = !!panels?.querySelector('#model-groups, #step-assignments');",
    "const badges = flow?.querySelectorAll('[data-step=answer] .badges > button.model');",
    revealActiveModel ? "badges?.[1]?.focus({ preventScroll: true }); badges?.[1]?.click();" : "",
    "const glyph = badge => badge.querySelector('.glyph[data-symbol=anthropic] > svg > path');",
    "const grouped = !!(badges?.length === 2 && badges[1].dataset.active === 'true' && !badges[0].dataset.active",
    "&& glyph(badges[1])?.getBoundingClientRect().width > 0 && glyph(badges[0])?.getAttribute('d')",
    "&& glyph(badges[1]).getAttribute('d') === glyph(badges[0]).getAttribute('d')",
    "&& badges[1].getAttribute('aria-label')?.includes('claude-opus-5-5')",
    "&& badges[1].getAttribute('aria-label')?.includes('Second account')",
    "&& panels?.querySelector('.model-choice[aria-current=true] .model-connector')?.textContent === 'Second account'",
    "&& panels.querySelector('.model-choice[aria-current=true] .model-allowance')?.textContent.includes('62.5% remaining')",
    "&& panels.querySelector('#step-assignments .model-connector')?.textContent === 'Second account'",
    "&& !panels.querySelector('input, select, button, [contenteditable], [tabindex]') && panels.scrollWidth <= panels.clientWidth + 1);",
    "const mode = root?.querySelector('[data-control=mode] [aria-pressed=true]')?.textContent;",
    "const otherMode = center('[data-control=mode] [aria-pressed=false]');",
    "const entry = root?.querySelector('.flow:not(.measuring) [data-step=decide]')?.getBoundingClientRect();",
    "const start = flow?.querySelector('.start')?.getBoundingClientRect();",
    "const style = scroller && getComputedStyle(scroller);",
    "const entryVisible = !!(entry && canvas && entry.left >= canvas.left && entry.right <= canvas.right && entry.top >= canvas.top && entry.bottom <= canvas.bottom);",
    "const totals = root?.querySelector('.workflow-summary .totals')?.textContent;",
    "const controls = root?.querySelector('.settings')?.getBoundingClientRect().height;",
    "const step = flow?.querySelector('[data-step=decide]');",
    "const outcomes = step?.querySelectorAll(':scope > .outcomes > button.outcome[data-outcome]');",
    "const paths = [...(flow?.querySelectorAll('.wires > path') ?? [])];",
    "const input = paths.find(wire => wire.dataset.from === 'node:task');",
    // Tap the segment below the trigger. Its upper segment shares the waiting badge's touch target.
    "const segment = input && paths.find(wire => wire.dataset.from === input.dataset.to);",
    "const inputWire = segment?.getPointAtLength(segment.getTotalLength() / 2).matrixTransform(segment.getScreenCTM());",
    "const inputTraced = !!(input?.classList.contains('traced') && segment?.classList.contains('traced'));",
    "const hasOutcomes = !!(outcomes?.length === 4 && step.querySelector(':scope > button.comment svg') && step.querySelector('.task-outline')",
    "&& !flow.querySelector('.decision, [marker-end]') && [...outcomes].every(button => {",
    "const id = button.dataset.outcome;",
    "const path = paths.find(wire => wire.dataset.from === 'node:decide' && wire.dataset.to === 'line:' + id);",
    "const queue = [...flow.querySelectorAll('.count[data-edge]')].find(label => label.dataset.edge === id);",
    "const tip = button.querySelector('svg')?.getBoundingClientRect();",
    "const start = path?.getPointAtLength(0).matrixTransform(path.getScreenCTM());",
    "return tip && start && Math.hypot(start.x - tip.left - tip.width / 2, start.y - tip.bottom) < 1",
    "&& button.textContent === queue?.querySelector('.guard')?.textContent; }));",
    "const live = mode === 'In progress' && !controls && totals?.includes('0 waiting') && totals.includes('0 running')",
    "&& step?.querySelector('.running')?.textContent === '0 running' && !flow.querySelector('.step-metric, .wait');",
    "const finished = mode === 'Finished' && controls > 0 && totals === '1 finished'",
    "&& step?.querySelector('.step-count.finished > .visits')?.textContent === '1 ran · 100%'",
    "&& step.querySelector('.step-count.finished > .step-metric')?.textContent === statistic + ': 2s'",
    "&& flow.querySelector('.wait')?.textContent === statistic + ': 1s' && !flow.querySelector('.running, .queued');",
    "const hasRuntime = !!(live || finished) && !root.querySelector('.flow.measuring');",
    "const shapes = [...(root?.querySelectorAll('.flow:not(.measuring) > :not(.wires)') ?? [])];",
    "const visibleShapes = canvas ? shapes.filter((shape) => { const rect = shape.getBoundingClientRect();",
    "return rect.width > 0 && rect.height > 0 && rect.bottom > Math.max(0, canvas.top) && rect.top < Math.min(innerHeight, canvas.bottom)",
    "&& rect.right > Math.max(0, canvas.left) && rect.left < Math.min(innerWidth, canvas.right); }).length : 0;",
    "return { url: location.href, ready: document.readyState, rootChildren: document.getElementById('root')?.childElementCount,",
    "hostOS: window.$$EXPO_DOM_HOST_OS, width: innerWidth, height: innerHeight, bodyHeight: document.body?.clientHeight,",
    "zoomIn, recenter, average, statistic, light, hasPanels, grouped, hasOutcomes, mode, otherMode, entry: entry && { x: entry.left - canvas.left, y: entry.top - canvas.top },",
    "graphCenter: center('.stage > .flow'), resetZoom, expand, exitFullscreen, fullscreen,",
    "startOffset: start && start.left + start.width / 2 - canvas.left - canvas.width / 2,",
    "inputWire: inputWire && { x: inputWire.x, y: inputWire.y }, inputTraced,",
    "nativeScroll: !!(scroller && (scroller.scrollLeft || scroller.scrollTop || [style.overflowX, style.overflowY].some(v => v === 'auto' || v === 'scroll'))),",
    "scale: flow && new DOMMatrixReadOnly(getComputedStyle(flow.parentElement).transform).a,",
    "shapes: shapes.length, visibleShapes, entryVisible, hasRuntime, canvas: canvas?.toJSON(), text: root?.querySelector('.editor')?.innerText.slice(0, 1500) }; })()",
  ].join(" ")) as DrawnDiagram | undefined;
}

const visibleCanvasHeight = 120;

// Wait for Expo to match the document height before using screen coordinates for gestures.
const drawsInFrame = (diagram: DrawnDiagram | undefined) => diagram !== undefined && diagram.hasRuntime && diagram.mode === "In progress" &&
  Math.abs(diagram.height - diagram.bodyHeight) <= 1 && diagram.entryVisible && diagram.visibleShapes > 2 &&
  Math.abs(diagram.startOffset) < 1 && !diagram.nativeScroll &&
  diagram.canvas !== undefined && diagram.canvas.height >= visibleCanvasHeight && diagram.canvas.width > 0;

async function waitForDiagram(ready: (diagram: DrawnDiagram) => boolean = drawsInFrame) {
  const deadline = Date.now() + 60000;
  let latest: DrawnDiagram | undefined;
  while (Date.now() < deadline) {
    try {
      latest = await inspectDiagram() ?? latest;
      if (latest && ready(latest)) break;
    } catch (error) {
      console.log(String(error));
    }
    await Bun.sleep(500);
  }
  return latest;
}

async function requireDiagram({ ready, failure }: { ready: (frame: DrawnDiagram) => boolean; failure: string }) {
  const frame = await waitForDiagram(ready);
  if (!frame || !ready(frame)) throw new Error(failure + ". Last frame: " + JSON.stringify(frame));
  return frame;
}

function graphCentered({ frame, visibleBottom, scale }: { frame: DrawnDiagram; visibleBottom: number; scale: number }) {
  return frame.hasRuntime && !frame.nativeScroll && frame.scale === scale && frame.graphCenter !== undefined && frame.canvas !== undefined &&
    Math.abs(frame.graphCenter.x - frame.canvas.left - frame.canvas.width / 2) < 1 &&
    Math.abs(frame.graphCenter.y - (frame.canvas.top + Math.min(frame.canvas.bottom, visibleBottom)) / 2) < 1;
}

async function checkFullscreen({ appearance, xml, webView, traced }: {
  appearance: "light" | "dark"; xml: string; webView: Bounds; traced: DrawnDiagram;
}) {
  // Measure the usable Android screen before the header disappears, excluding both system bars.
  const header = boundsOf(xml.match(/<node [^>]*content-desc="Sections"[^>]*>/)?.[0] ?? "");
  const scroll = boundsOf(xml.match(/<node [^>]*class="android\.widget\.ScrollView"[^>]*>/)?.[0] ?? "");
  if (!header || !scroll) throw new Error("Missing Android page bounds");
  const embedded = touchTarget({ view: webView, width: traced.width });
  const screen = { ...scroll, top: header.top };
  const fills = (view: Bounds | undefined, target: Bounds) => view !== undefined &&
    Math.abs(view.top - target.top) <= 1 && Math.abs(view.bottom - target.bottom) <= 1 &&
    Math.abs(view.left - target.left) <= 1 && Math.abs(view.right - target.right) <= 1;
  let page = traced;
  for (const exit of ["button", "back"] as const) {
    if (!page.expand) throw new Error("Missing Expand workflow control");
    await embedded.press(page.expand);
    const full = await requireDiagram({
      ready: frame => frame.fullscreen && frame.hasRuntime && frame.inputTraced && frame.scale === page.scale &&
        Math.abs(frame.width * embedded.pixels - (screen.right - screen.left)) <= embedded.pixels &&
        Math.abs(frame.height * embedded.pixels - (screen.bottom - screen.top)) <= embedded.pixels,
      failure: "Expanding did not fill the Android viewport at the selected zoom and path",
    });
    const view = webViewIn(await capture(appearance + "-fullscreen-" + exit));
    await Bun.write(evidence + appearance + "-fullscreen-" + exit + ".json", JSON.stringify({ screen, view, full }, null, 2));
    if (!view || !fills(view, screen) || !full.canvas || full.nativeScroll ||
        Math.abs(full.canvas.width - full.width) > 2 || Math.abs(full.canvas.bottom - full.height) > 2 ||
        full.canvas.height <= (webView.bottom - webView.top) / embedded.pixels) {
      throw new Error("The expanded canvas did not use the space between Android's system bars");
    }
    const control = full.exitFullscreen;
    if (!control || control.x < full.width - 40 || control.x >= full.width || control.y <= 0 || control.y > 40) {
      throw new Error("Exit fullscreen was not visible at the top right");
    }
    const expanded = touchTarget({ view, width: full.width });
    let scale = full.scale;
    if (exit === "button") {
      const x = expanded.screenX(full.width / 2);
      const y = full.canvas.top + 20;
      await shell("input", "swipe", x, expanded.screenY(y), x, expanded.screenY(y + 80), "350");
      const moved = await requireDiagram({
        ready: frame => frame.fullscreen && frame.inputTraced && frame.entry?.y > full.entry.y + 20,
        failure: "Panning in fullscreen did not move the selected graph",
      });
      await expanded.press({ x: full.width / 2, y });
      await requireDiagram({ ready: frame => frame.fullscreen && frame.hasRuntime && !frame.inputTraced, failure: "Fullscreen selection did not clear" });
      if (!moved.inputWire || !moved.zoomIn) throw new Error("Missing fullscreen line or zoom control");
      await expanded.press(moved.inputWire);
      await requireDiagram({ ready: frame => frame.fullscreen && frame.inputTraced, failure: "Tapping a line in fullscreen did not select it" });
      await expanded.press(moved.zoomIn);
      const zoomed = await requireDiagram({
        ready: frame => frame.fullscreen && frame.inputTraced && frame.scale > full.scale,
        failure: "Zoom in did not enlarge the selected graph in fullscreen",
      });
      scale = zoomed.scale;
      if (!zoomed.recenter) throw new Error("Missing fullscreen Recenter control");
      await expanded.press(zoomed.recenter);
      await requireDiagram({
        ready: frame => frame.fullscreen && frame.inputTraced && graphCentered({ frame, visibleBottom: full.height, scale }),
        failure: "Recenter did not center the selected graph at the current zoom in fullscreen",
      });
      await capture(appearance + "-fullscreen-centered");
      await expanded.press(control);
    } else {
      await shell("input", "keyevent", "KEYCODE_BACK");
    }
    page = await requireDiagram({
      ready: frame => !frame.fullscreen && !!frame.expand && frame.hasRuntime && frame.inputTraced && frame.scale === scale &&
        frame.width === traced.width && Math.abs(frame.height - frame.bodyHeight) <= 1,
      failure: "Fullscreen exit via " + exit + " lost the diagram, zoom or selection",
    });
    const returned = await capture(appearance + "-exit-" + exit);
    if (!fills(webViewIn(returned), webView) || !centerOf(returned, "jive-sh") || !centerOf(returned, "commentAnswering")) {
      throw new Error("Fullscreen exit via " + exit + " did not restore the original workflow and scroll position");
    }
  }
  if (!page.resetZoom) throw new Error("Missing Reset zoom after leaving fullscreen");
  await embedded.press(page.resetZoom);
  return await requireDiagram({
    ready: frame => drawsInFrame(frame) && frame.inputTraced && frame.scale === traced.scale,
    failure: "Could not return to the selected input path after leaving fullscreen",
  });
}

try {
  await shell("wm", "size", "824x1830");
  await shell("wm", "density", "320");
  console.log(await shell("wm", "size"), await shell("wm", "density"), "(412 × 915 dp)");
  await adb("reverse", "tcp:8765", "tcp:8765");
  await adb("install", "-r", "android/app/build/outputs/apk/release/app-release.apk");
  await adb("logcat", "-c");
  for (const appearance of ["dark", "light"] as const) {
    fixture.configure(appearance);
    await checkDiagram(appearance);
    await shell("am", "force-stop", app);
  }
} catch (error) {
  await capture("failure").catch(() => undefined);
  console.error(error);
  process.exitCode = 1;
} finally {
  await Bun.write(evidence + "logcat.txt", await text("logcat", "-d", "-v", "threadtime"));
  fixture.server.stop(true);
}

async function checkDiagram(appearance: "light" | "dark") {
  const shot = (name: string) => capture(appearance + "-" + name);
  const prefix = evidence + appearance + "-";
  await launch();
  console.log("Android app PID", (await shell("pidof", app)).trim());
  await awaitOta();
  if (appearance === "dark") {
    await tap("Organizations");
    await tap("Workflows");
    await tap("Open commentAnswering");
  }
  const diagram = await waitForDiagram(frame => drawsInFrame(frame) && frame.light === (appearance === "light"));
  const graphReads = fixture.graphReads();
  const activityReads = fixture.activityReads();
  await Bun.write(prefix + "diagram.json", JSON.stringify({ updateId: fixture.updateId, graphReads, activityReads, diagram }, null, 2));
  console.log("Native workflow diagram", JSON.stringify({ graphReads, activityReads, diagram }));
  const xml = await shot("comment-answering");
  if (appearance === "light" && (!centerOf(xml, "jive-sh") || !centerOf(xml, "commentAnswering") || graphReads < 1)) {
    throw new Error("After force-stop, Jive did not reopen jive-sh › Workflows › commentAnswering without taps");
  }
  // Use the outer WebView's visible bounds, available even before the accessibility tree includes its controls.
  const webView = webViewIn(xml);
  const topHasFigure = webView !== undefined && diagram?.canvas !== undefined &&
    (webView.bottom - webView.top) / ((webView.right - webView.left) / diagram.width) - diagram.canvas.top >= visibleCanvasHeight;
  if (graphReads < 1 || activityReads < 1 || !drawsInFrame(diagram) || !topHasFigure || !webView || !diagram?.canvas || !diagram.zoomIn) {
    for (let step = 0; step < 5; step++) await shell("input", "swipe", "410", "1500", "410", "650", "350");
    await shot("comment-answering-figures");
    throw new Error("The registered commentAnswering diagram is absent from the top of the 412 × 915 Android screen");
  }

  if (!diagram.hasOutcomes || diagram.light !== (appearance === "light") ||
    (appearance === "light" ? !diagram.grouped : diagram.hasPanels)) {
    throw new Error("Unexpected " + appearance + " task outlets, account details or theme: " + JSON.stringify(diagram));
  }

  // Drive the native touch path. A DOM event alone would bypass the surrounding Android ScrollView.
  const { pixels, screenY, press } = touchTarget({ view: webView, width: diagram.width });
  if (!diagram.inputWire || diagram.inputTraced) throw new Error("Expected an unselected task input path");
  await press(diagram.inputWire);
  const traced = await requireDiagram({
    ready: frame => frame.inputTraced,
    failure: "The task input path did not stay highlighted after a tap",
  });
  await shot("selected-path");
  let current = await checkFullscreen({ appearance, xml, webView, traced });
  for (const mode of ["Finished", "In progress"]) {
    const point = current.otherMode;
    if (!point) throw new Error("Missing switch to " + mode);
    await press(point);
    const ready = (frame: DrawnDiagram) => frame.mode === mode && frame.hasRuntime && frame.entryVisible &&
      !frame.nativeScroll && Math.abs(frame.height - frame.bodyHeight) <= 1;
    const next = await waitForDiagram(ready);
    if (!next || !ready(next)) throw new Error("Switch to " + mode + " failed: " + next?.text);
    if (!next.inputTraced) throw new Error("Switch to " + mode + " cleared the selected path");
    const view = webViewIn(await shot(mode === "Finished" ? "finished" : "in-progress"));
    if (view?.top !== webView.top) throw new Error("Switching to " + mode + " scrolled the page");
    current = next;
    if (mode === "Finished") {
      if (!next.average || next.statistic !== "p90") throw new Error("Missing Average or initial p90");
      await press(next.average);
      const average = await waitForDiagram(frame => ready(frame) && frame.statistic === "Average");
      if (!average || !ready(average) || average.statistic !== "Average") throw new Error("Average did not update the task and queue");
      await shot("average");
      current = average;
    }
  }
  if (!drawsInFrame(current) || current.canvas?.top !== diagram.canvas.top) throw new Error("In progress did not restore the initial view");
  const x = String(Math.round((webView.left + webView.right) / 2));
  const upper = screenY(diagram.canvas.top + 20);
  const lower = screenY(diagram.canvas.top + 100);
  const swipe = async ({ before, down }: { before: DrawnDiagram; down: boolean }) => {
    await shell("input", "swipe", x, down ? upper : lower, x, down ? lower : upper, "350");
    const moved = (frame: DrawnDiagram) => !frame.nativeScroll && (frame.entry.y - before.entry.y) * (down ? 1 : -1) > 20;
    const after = await waitForDiagram(moved);
    if (!after || !moved(after)) throw new Error("The graph did not follow the swipe from " + JSON.stringify(before.entry));
    return after;
  };
  // Pull the graph below its starting position, then swipe on the newly exposed background.
  const panned = await swipe({ before: current, down: true });
  if (!panned.inputTraced) throw new Error("Panning cleared the selected path");
  await press({ x: diagram.width / 2, y: diagram.canvas.top + 20 });
  const cleared = await waitForDiagram(frame => frame.hasRuntime && !frame.inputTraced);
  if (!cleared?.hasRuntime || cleared.inputTraced) throw new Error("Tapping empty canvas did not clear the path");
  const afterPan = webViewIn(await shot("panned"));
  if (afterPan?.top !== webView.top) throw new Error("Swiping inside the diagram moved the Android page");
  const fromBlank = await swipe({ before: panned, down: true });
  const reversed = await swipe({ before: fromBlank, down: false });
  if (webViewIn(await tree(appearance + "-reversed"))?.top !== webView.top) throw new Error("Panning on empty canvas moved the Android page");
  await press(diagram.zoomIn);
  const zoomed = await waitForDiagram(frame => frame.scale > diagram.scale);
  await Bun.write(prefix + "gestures.json", JSON.stringify({ panned, fromBlank, reversed, zoomed }, null, 2));
  if (!zoomed || !(zoomed.scale > diagram.scale)) throw new Error("Tapping Zoom in did not enlarge the workflow");
  const afterZoom = webViewIn(await shot("zoomed"));
  if (afterZoom?.top !== webView.top) throw new Error("Tapping Zoom in moved the Android page");

  if (!zoomed.recenter) throw new Error("Missing Recenter control");
  await press(zoomed.recenter);
  const visibleBottom = (webView.bottom - webView.top) / pixels;
  const isCentered = (frame: DrawnDiagram) => graphCentered({ frame, visibleBottom, scale: zoomed.scale });
  const centered = await waitForDiagram(isCentered);
  await Bun.write(prefix + "recentered.json", JSON.stringify({ visibleBottom, centered }, null, 2));
  if (!centered || !isCentered(centered) || webViewIn(await shot("recentered"))?.top !== webView.top) {
    throw new Error("Recenter did not center the workflow at the current zoom without scrolling the page");
  }
  if (!centered.resetZoom) throw new Error("Missing Reset zoom control");
  await press(centered.resetZoom);
  const restored = (frame: DrawnDiagram) => drawsInFrame(frame) && frame.scale === diagram.scale &&
    Math.abs(frame.entry.x - diagram.entry.x) < 1 && Math.abs(frame.entry.y - diagram.entry.y) < 1;
  const reset = await waitForDiagram(restored);
  if (!reset || !restored(reset) || webViewIn(await shot("reset"))?.top !== webView.top) {
    throw new Error("Reset zoom did not restore the initial diagram without scrolling the page");
  }

  const beside = String(Math.round(webView.left / 2));
  await shell("input", "swipe", beside, lower, beside, upper, "350");
  const afterSwipe = webViewIn(await shot("page-scrolled"));
  const scrolled = await inspectDiagram();
  console.log("Android gestures", { start: diagram.entry, pan: panned.entry, fromBlank: fromBlank.entry, reversed: reversed.entry, zoom: zoomed.scale, webView, afterPan, afterZoom, afterSwipe });
  if (!afterSwipe || afterSwipe.top >= webView.top) throw new Error("Swiping beside the diagram did not scroll the Android page");
  if (scrolled?.entry.x !== reset.entry.x || scrolled.entry.y !== reset.entry.y || scrolled.scale !== reset.scale || scrolled.nativeScroll) {
    throw new Error("A page swipe changed the diagram");
  }
  if (appearance === "light") {
    await inspectDiagram(true);
    await shot("active-model");
  }
}
