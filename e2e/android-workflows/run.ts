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
  if (!fixture.isRunningUpdate()) throw new Error("The emulator never checked in on fixture OTA " + fixture.updateId());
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
  startCenter?: { x: number; y: number };
  endCenter?: { x: number; y: number };
  entry: { x: number; y: number };
  startOffset: number;
  nativeScroll: boolean;
  scale: number;
  expand?: { x: number; y: number };
  exitFullscreen?: { x: number; y: number };
  fullscreen: boolean;
  zoomIn?: { x: number; y: number };
  nextStart?: { x: number; y: number };
  nextEnd?: { x: number; y: number };
  key?: { x: number; y: number };
  keyOpen: boolean;
  keyBottom?: number;
  groupOpen: boolean;
  resetZoom?: { x: number; y: number };
  average?: { x: number; y: number };
  statistic?: string;
  light: boolean;
  grouped: boolean;
  hasPanels: boolean;
  hasOutcomes: boolean;
  inputWire?: { x: number; y: number };
  task?: { x: number; y: number };
  label?: { x: number; y: number };
  inputTraced: boolean;
  steps: string[];
  subWorkflow?: { x: number; y: number };
  tooltip?: { side: string; left: number; top: number; right: number; bottom: number; width: number };
  mode?: string;
  otherMode?: { x: number; y: number };
  text: string;
}
const processId = async () => (await shell("pidof", app).catch(() => "")).trim().split(/\s+/)[0] || undefined;

async function evaluateInDiagram(expression: string): Promise<unknown> {
  const pid = await processId();
  if (!pid) return;
  const endpoint = "webview_devtools_remote_" + pid;
  await adb("forward", "tcp:9222", "localabstract:" + endpoint);
  const pages = await fetch("http://127.0.0.1:9222/json", { signal: AbortSignal.timeout(3000) }).then((r) => r.json()) as Array<{ url: string; webSocketDebuggerUrl: string }>;
  const page = pages.find(({ url }) => url.startsWith("file:")) ?? pages[0];
  if (!page) return;
  return await evaluate(page.webSocketDebuggerUrl, expression);
}

async function inspectDiagram(revealActiveModel = false): Promise<DrawnDiagram | undefined> {
  return await evaluateInDiagram([
    "(() => {",
    "const root = document.querySelector('.jive-activity > div')?.shadowRoot;",
    "const scroller = root?.querySelector('.canvas');",
    "const canvas = scroller?.getBoundingClientRect();",
    "const flow = scroller?.querySelector('.flow:not(.measuring)');",
    "const center = selector => { const box = root?.querySelector(selector)?.getBoundingClientRect();",
    "return box?.width && box.height ? { x: box.x + box.width / 2, y: box.y + box.height / 2 } : undefined; };",
    "const visible = selector => [...(flow?.querySelectorAll(selector) ?? [])].map(node => node.getBoundingClientRect())",
    ".map(box => ({ x: box.x + box.width / 2, y: box.y + box.height / 2 }))",
    ".find(point => canvas && point.x > canvas.left + 8 && point.x < canvas.right - 8 && point.y > canvas.top + 8 && point.y < canvas.bottom - 8);",
    "const zoomIn = center('button[aria-label=\"Zoom in\"]');",
    "const expand = center('button.expand[aria-label=\"Expand workflow\"]');",
    "const exitFullscreen = center('button.exit-fullscreen[aria-label=\"Exit fullscreen\"]');",
    "const fullscreen = !!scroller?.closest('dialog.fullscreen[open]');",
    "const nextStart = center('button.next-start');",
    "const nextEnd = center('button.next-end');",
    "const key = center('button.key-toggle');",
    "const legend = root?.querySelector('#key:not([hidden])');",
    "const keyOpen = !!root?.querySelector('button.key-toggle[aria-expanded=true]') && !!legend;",
    "const keyBottom = legend && legend.scrollHeight > legend.clientHeight ? legend.getBoundingClientRect().bottom : undefined;",
    "const resetZoom = center('button[aria-label=\"Reset zoom\"]');",
    "const average = center('button[data-stat=average]');",
    "const statistic = root?.querySelector('[data-control=stat] [aria-pressed=true]')?.textContent;",
    "const light = !!root?.querySelector('.editor.light');",
    "const panels = root?.querySelector('.canvas + .model-panels');",
    "const hasPanels = !!panels?.querySelector('#model-groups, #step-assignments');",
    "const stack = flow?.querySelector('[data-step=answer] .badges > button.model-stack');",
    "const badges = stack?.querySelectorAll('.model');",
    revealActiveModel ? "stack?.focus({ preventScroll: true }); stack?.click();" : "",
    "const rows = root?.querySelectorAll('#hint table tbody tr');",
    "const groupOpen = !!(rows?.length === 4 && rows[2].textContent === 'Claude Max (Second account)5 hr37.5%Unknown'",
    "&& rows[3].textContent.startsWith('1 week20%'));",
    "const glyph = badge => badge.querySelector('.glyph[data-symbol=anthropic] > svg > path');",
    "const grouped = !!(badges?.length === 2 && badges[1].dataset.active === 'true' && !badges[0].dataset.active",
    "&& glyph(badges[1])?.getBoundingClientRect().width > 0 && glyph(badges[0])?.getAttribute('d')",
    "&& glyph(badges[1]).getAttribute('d') === glyph(badges[0]).getAttribute('d')",
    "&& badges[0].getBoundingClientRect().bottom <= badges[1].getBoundingClientRect().top",
    "&& stack.getAttribute('aria-label')?.includes('Writing') && stack.getAttribute('aria-label')?.includes('Second account')",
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
    "const child = flow?.querySelector('[data-step=acknowledge] .copy')?.getBoundingClientRect();",
    "const childRight = child && canvas && Math.min(child.right, canvas.right);",
    // It runs past the right edge of a phone. Tap the part in view.
    "const subWorkflow = childRight - child?.left > 40 ? { x: (child.left + childRight) / 2, y: child.y + child.height / 2 } : undefined;",
    "const hint = root?.querySelector('#hint:not([hidden])');",
    "const tooltip = hint && { side: hint.dataset.side, ...hint.getBoundingClientRect().toJSON() };",
    "return { url: location.href, ready: document.readyState, rootChildren: document.getElementById('root')?.childElementCount,",
    "hostOS: window.$$EXPO_DOM_HOST_OS, width: innerWidth, height: innerHeight, bodyHeight: document.body?.clientHeight,",
    "zoomIn, nextStart, nextEnd, key, keyOpen, keyBottom, groupOpen, average, statistic, light, hasPanels, grouped, hasOutcomes, mode, otherMode, entry: entry && { x: entry.left - canvas.left, y: entry.top - canvas.top },",
    "startCenter: center('.stage > .flow .start'), endCenter: center('.stage > .flow .end'), resetZoom, expand, exitFullscreen, fullscreen,",
    "startOffset: start && start.left + start.width / 2 - canvas.left - canvas.width / 2,",
    "inputWire: inputWire && { x: inputWire.x, y: inputWire.y }, inputTraced,",
    "task: visible('[data-step=decide] .copy .name'), label: visible('[data-step=decide] > .outcomes > button.outcome'),",
    "steps: [...(flow?.querySelectorAll('[data-step]') ?? [])].map(step => step.dataset.step), subWorkflow, tooltip,",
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

/** Wait for native controls, which the app draws outside the WebView. */
async function awaitComments(shown: boolean, name: string) {
  const deadline = Date.now() + 25000;
  while (Date.now() < deadline) {
    if ((centerOf(await tree(), "Close comments") !== undefined) === shown) return await capture(name);
    await Bun.sleep(400);
  }
  await capture(name);
  throw new Error("Comments never " + (shown ? "appeared over" : "closed over") + " the fullscreen workflow in " + name);
}

function symbolCentered({ frame, visibleBottom, scale, symbol }: {
  frame: DrawnDiagram; visibleBottom: number; scale: number; symbol: "startCenter" | "endCenter";
}) {
  const point = frame[symbol];
  return frame.hasRuntime && !frame.nativeScroll && frame.scale === scale && point !== undefined && frame.canvas !== undefined &&
    Math.abs(point.x - frame.canvas.left - frame.canvas.width / 2) < 1 &&
    Math.abs(point.y - (frame.canvas.top + Math.min(frame.canvas.bottom, visibleBottom)) / 2) < 1;
}

// Read the OS bar edges independently of the app. The app's own header and scrolling page can also be inset twice.
async function systemBounds(appearance: string): Promise<Bounds> {
  const display = await shell("dumpsys", "window", "displays");
  await Bun.write(evidence + appearance + "-display.txt", display);
  const bar = (name: "statusBars" | "navigationBars") => {
    const line = display.split("\n").find(row => row.includes("type=" + name + " ") && row.includes("visible=true"));
    const frame = line?.match(/frame=(\[\d+,\d+\]\[\d+,\d+\])/i)?.[1];
    const bounds = frame && boundsOf('bounds="' + frame + '"');
    if (!bounds) throw new Error("No Android " + name + " bounds in " + line);
    return bounds;
  };
  const status = bar("statusBars");
  const navigation = bar("navigationBars");
  return { left: status.left, right: status.right, top: status.bottom, bottom: navigation.top };
}

async function checkFullscreen({ appearance, xml, webView, traced }: {
  appearance: "light" | "dark"; xml: string; webView: Bounds; traced: DrawnDiagram;
}) {
  const screen = await systemBounds(appearance);
  const header = boundsOf(xml.match(/<node [^>]*content-desc="Sections"[^>]*>/)?.[0] ?? "");
  const scroll = boundsOf(xml.match(/<node [^>]*class="android\.widget\.ScrollView"[^>]*>/)?.[0] ?? "");
  if (!header || !scroll || Math.abs(header.top - screen.top) > 1 || Math.abs(scroll.bottom - screen.bottom) > 1) {
    throw new Error("Android page did not match its system bars: " + JSON.stringify({ screen, header, scroll }));
  }
  const embedded = touchTarget({ view: webView, width: traced.width });
  const fills = (view: Bounds | undefined, target: Bounds) => view !== undefined &&
    Math.abs(view.top - target.top) <= 1 && Math.abs(view.bottom - target.bottom) <= 1 &&
    Math.abs(view.left - target.left) <= 1 && Math.abs(view.right - target.right) <= 1;
  let page = traced;
  for (const use of ["controls", "taps"] as const) {
    if (!page.expand) throw new Error("Missing Expand workflow control");
    await embedded.press(page.expand);
    const full = await requireDiagram({
      ready: frame => frame.fullscreen && frame.hasRuntime && frame.inputTraced && frame.scale === page.scale &&
        Math.abs(frame.width * embedded.pixels - (screen.right - screen.left)) <= embedded.pixels &&
        Math.abs(frame.height * embedded.pixels - (screen.bottom - screen.top)) <= embedded.pixels,
      failure: "Expanding did not fill the Android viewport at the selected zoom and path",
    });
    const view = webViewIn(await capture(appearance + "-fullscreen-" + use));
    await Bun.write(evidence + appearance + "-fullscreen-" + use + ".json", JSON.stringify({ screen, view, full }, null, 2));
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
    if (use === "controls") {
      if (!full.key || full.keyOpen) throw new Error("Expected a closed workflow key");
      await expanded.press(full.key);
      const opened = await requireDiagram({ ready: frame => frame.keyOpen, failure: "Key did not open" });
      if (opened.canvas?.top !== full.canvas.top || opened.canvas.height !== full.canvas.height ||
        opened.startCenter?.y !== full.startCenter?.y || !opened.inputTraced || opened.scale !== full.scale) {
        throw new Error("Opening Key shifted the canvas or lost the selected path");
      }
      await capture(appearance + "-key");
      await expanded.press(full.key);
      await requireDiagram({ ready: frame => !frame.keyOpen, failure: "Key did not close" });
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
      if (!zoomed.nextEnd) throw new Error("Missing fullscreen Next end control");
      await expanded.press(zoomed.nextEnd);
      await requireDiagram({
        ready: frame => frame.fullscreen && frame.inputTraced && symbolCentered({ frame, visibleBottom: full.height, scale, symbol: "endCenter" }),
        failure: "Next end did not center the first end at the current zoom in fullscreen",
      });
      await capture(appearance + "-fullscreen-centered");
    } else {
      const back = () => shell("input", "keyevent", "KEYCODE_BACK");
      const stays = (after: string, ready: (frame: DrawnDiagram) => boolean = () => true) => requireDiagram({
        ready: frame => frame.fullscreen && frame.hasRuntime && frame.scale === scale &&
          Math.abs(frame.height * expanded.pixels - (screen.bottom - screen.top)) <= expanded.pixels && ready(frame),
        failure: "The workflow did not stay fullscreen at the same zoom after " + after,
      });
      // The first visit left an end in the center. Bring the first task back without changing the zoom.
      if (!full.nextStart) throw new Error("Missing fullscreen Next start control");
      await expanded.press(full.nextStart);
      const { inputWire } = await stays("Next start", frame => !!frame.task && !!frame.label && !!frame.inputWire);
      for (const kind of ["task", "label"] as const) {
        const point = (await stays("the previous step"))[kind];
        if (!point) throw new Error("No " + kind + " to tap in fullscreen");
        await expanded.press(point);
        const opened = await awaitComments(true, appearance + "-fullscreen-" + kind);
        const close = centerOf(opened, "Close comments")!;
        if (close[1]! <= screen.top || close[1]! >= screen.bottom || !fills(webViewIn(opened), screen)) {
          throw new Error("Comments on a " + kind + " did not open over the fullscreen workflow");
        }
        await stays("tapping a " + kind);
        await back();
        await awaitComments(false, appearance + "-fullscreen-" + kind + "-closed");
        await stays("closing the comments on a " + kind);
      }
      await expanded.press(inputWire!);
      await stays("tapping a line", frame => frame.inputTraced);
      await back();
      await back();
      await Bun.sleep(1000);
      await stays("Back with nothing open", frame => frame.inputTraced);
    }
    await expanded.press(control);
    page = await requireDiagram({
      ready: frame => !frame.fullscreen && !!frame.expand && frame.hasRuntime && frame.inputTraced && frame.scale === scale &&
        frame.width === traced.width && Math.abs(frame.height - frame.bodyHeight) <= 1,
      failure: "Leaving fullscreen after " + use + " lost the diagram, zoom or selection",
    });
    const returned = await capture(appearance + "-exit-" + use);
    if (!fills(webViewIn(returned), webView) || !centerOf(returned, "jive-sh") || !centerOf(returned, "commentAnswering")) {
      throw new Error("Leaving fullscreen after " + use + " did not restore the original workflow and scroll position");
    }
  }
  if (!page.resetZoom) throw new Error("Missing Reset zoom after leaving fullscreen");
  await embedded.press(page.resetZoom);
  return await requireDiagram({
    ready: frame => drawsInFrame(frame) && frame.inputTraced && frame.scale === traced.scale,
    failure: "Could not return to the selected input path after leaving fullscreen",
  });
}

/** Uses the model tooltip, the comment box with Android's keyboard, and a sub-workflow without leaving fullscreen. */
async function checkOverDiagram(appearance: "light" | "dark") {
  const shot = (name: string) => capture(appearance + "-over-" + name);
  const back = () => shell("input", "keyevent", "KEYCODE_BACK");
  const targetIn = (xml: string, frame: DrawnDiagram) => {
    const view = webViewIn(xml);
    if (!view) throw new Error("No workflow on the Android screen");
    return touchTarget({ view, width: frame.width });
  };
  const awaitScreen = async ({ ready, name, failure }: { ready: (xml: string) => boolean; name: string; failure: string }) => {
    const deadline = Date.now() + 25000;
    while (Date.now() < deadline) {
      if (ready(await tree())) return await shot(name);
      await Bun.sleep(400);
    }
    await shot(name);
    throw new Error(failure);
  };
  const embedded = await requireDiagram({ ready: frame => frame.groupOpen && !!frame.tooltip && !!frame.expand, failure: "No open model tooltip to expand" });
  await targetIn(await tree(), embedded).press(embedded.expand!);
  const full = await requireDiagram({
    ready: ({ fullscreen, groupOpen, width, height, tooltip, canvas }) => fullscreen && groupOpen && width > embedded.width &&
      tooltip !== undefined && canvas !== undefined && tooltip.side === "left" && Math.abs(tooltip.width - embedded.tooltip!.width) < 1 &&
      tooltip.left >= 0 && tooltip.right <= width && tooltip.top >= canvas.top && tooltip.bottom <= height,
    failure: "The model tooltip did not stay open and in view to the left of its icons in fullscreen",
  });
  const { press, screenX, screenY } = targetIn(await shot("model-tooltip"), full);
  const { tooltip, canvas, zoomIn } = full;
  await Bun.write(evidence + appearance + "-over-model-tooltip.json", JSON.stringify({ tooltip, canvas, width: full.width }, null, 2));
  if (!tooltip || !canvas || !zoomIn) throw new Error("Missing Zoom in beside the model tooltip");
  await press(zoomIn);
  const zoomed = await requireDiagram({ ready: frame => frame.scale > full.scale && frame.groupOpen, failure: "Zooming closed the model tooltip" });
  if (Math.abs(zoomed.tooltip!.width / tooltip.width - zoomed.scale / full.scale) > 0.02) throw new Error("The model tooltip did not zoom with the diagram");
  const x = screenX(full.width / 2);
  await shell("input", "swipe", x, screenY(canvas.top + 40), x, screenY(canvas.top + 120), "350");
  await requireDiagram({
    ready: frame => frame.groupOpen && frame.entry.y > zoomed.entry.y + 20 &&
      Math.abs(frame.tooltip!.top - zoomed.tooltip!.top - (frame.entry.y - zoomed.entry.y)) < 1,
    failure: "The model tooltip did not move with the diagram",
  });
  await shot("model-tooltip-panned");
  await back();
  const closed = await requireDiagram({ ready: frame => !frame.groupOpen && frame.fullscreen, failure: "Back did not close only the model tooltip" });
  if (!closed.resetZoom) throw new Error("Missing Reset zoom in fullscreen");
  await press(closed.resetZoom);
  const start = await requireDiagram({ ready: frame => frame.scale === full.scale && !!frame.task && !!frame.subWorkflow, failure: "No tasks to tap in fullscreen" });

  // The emulator has a hardware keyboard, which hides Android's own unless it is asked for.
  await shell("settings", "put", "secure", "show_ime_with_hard_keyboard", "1");
  await press(start.task!);
  const box = centerOf(await awaitComments(true, appearance + "-over-comments"), "New comment");
  if (!box) throw new Error("No comment box over the fullscreen workflow");
  await shell("input", "tap", ...box.map(String));
  const keyboardTop = async () => {
    const line = (await shell("dumpsys", "window", "displays")).split("\n").find(row => row.includes("type=ime ") && row.includes("visible=true"));
    return line === undefined ? undefined : boundsOf('bounds="' + line.match(/frame=(\[\d+,\d+\]\[\d+,\d+\])/i)?.[1] + '"')?.top;
  };
  const openBy = Date.now() + 25000;
  while (await keyboardTop() === undefined && Date.now() < openBy) await Bun.sleep(400);
  await shell("input", "text", "Which%sexample");
  const typed = await awaitScreen({ name: "typing", ready: xml => xml.includes('text="Which example"'), failure: "The comment box did not take the typed text" });
  const keyboard = await keyboardTop();
  const field = boundsOf(typed.match(/<node [^>]*text="Which example"[^>]*>/)?.[0] ?? "");
  await Bun.write(evidence + appearance + "-over-typing.json", JSON.stringify({ keyboard, field }, null, 2));
  if (keyboard === undefined || !field || field.bottom > keyboard) throw new Error("The keyboard covered the comment box: " + JSON.stringify({ keyboard, field }));
  await requireDiagram({ ready: frame => frame.fullscreen, failure: "Typing a comment left fullscreen" });
  await back();
  const closeBy = Date.now() + 25000;
  while (await keyboardTop() !== undefined && Date.now() < closeBy) await Bun.sleep(400);
  if (!(await shot("typed")).includes('text="Which example"')) throw new Error("Closing the keyboard lost the comment");
  await back();
  await awaitComments(false, appearance + "-over-comments-closed");
  await requireDiagram({ ready: frame => frame.fullscreen && frame.height === start.height, failure: "Closing the comments did not restore the fullscreen workflow" });

  await press(start.subWorkflow!);
  const backToParent = "‹ Back to commentAnswering";
  await requireDiagram({ ready: frame => frame.fullscreen && frame.steps.includes("judge"), failure: "The sub-workflow did not open in fullscreen" });
  await awaitScreen({ name: "sub-workflow", ready: xml => centerOf(xml, backToParent) !== undefined, failure: "No way back from the sub-workflow" });
  await back();
  await Bun.sleep(1000);
  await requireDiagram({ ready: frame => frame.fullscreen && frame.steps.includes("judge"), failure: "Back left the fullscreen sub-workflow" });
  await tap(backToParent);
  const returned = await requireDiagram({ ready: frame => frame.fullscreen && frame.steps.includes("decide") && !!frame.exitFullscreen, failure: "Returning to the workflow left fullscreen" });
  await targetIn(await shot("back-from-sub-workflow"), returned).press(returned.exitFullscreen!);
  await requireDiagram({ ready: frame => !frame.fullscreen && !!frame.expand && frame.steps.includes("decide"), failure: "Exit fullscreen did not return to the page" });
  const page = await shot("exited");
  if (!centerOf(page, "jive-sh") || !centerOf(page, "commentAnswering")) throw new Error("Exit fullscreen did not return to the workflow's page");
}

/** Marks the open document and its drawing, so a later read tells whether they are still the same ones. */
const markDiagram = () => evaluateInDiagram([
  "(() => { const flow = document.querySelector('.jive-activity > div').shadowRoot.querySelector('.flow:not(.measuring)');",
  "window.jiveOpened = flow.jiveOpened = true; })()",
].join(" "));

interface Kept { document: boolean; drawing: boolean }
const readMarks = async () => await evaluateInDiagram([
  "(() => { const flow = document.querySelector('.jive-activity > div')?.shadowRoot?.querySelector('.flow:not(.measuring)');",
  "return { document: window.jiveOpened === true, drawing: flow?.jiveOpened === true }; })()",
].join(" ")) as Kept | undefined;

/** Opens another app over Jive. The emulator's launcher can stop responding and cover the screen with its own error. */
const leaveJive = async () => {
  await shell("am", "start", "-W", "-a", "android.settings.SETTINGS");
  await Bun.sleep(2000);
};

/** Leaves Jive and reopens it three ways: from the background, after Android ended its process, and into an update. */
async function checkReopen(appearance: "light" | "dark") {
  const results: object[] = [];
  const record = async (reopen: string, before: { pid: string | undefined }, startedAt: number) => {
    const result = { reopen, sameProcess: await processId() === before.pid, kept: await readMarks(), drawnWithinMs: Date.now() - startedAt };
    results.push(result);
    console.log("Reopened", JSON.stringify(result));
    await Bun.write(evidence + appearance + "-reopen.json", JSON.stringify(results, null, 2));
    return result;
  };

  // Start from the top of the page, then leave it slightly scrolled with the diagram's toolbar still visible.
  const first = webViewIn(await tree());
  if (!first) throw new Error("No workflow to reopen");
  const beside = String(Math.round(first.left / 2));
  for (let swipe = 0; swipe < 2; swipe++) await shell("input", "swipe", beside, "700", beside, "1500", "300");
  await shell("input", "swipe", beside, "1100", beside, "1010", "750");
  const view = webViewIn(await tree());
  const start = await requireDiagram({ ready: frame => frame.hasRuntime && !frame.fullscreen, failure: "No diagram to reopen" });
  if (!view || !start.inputWire || !start.zoomIn || !start.expand) throw new Error("Missing diagram controls before leaving Jive");
  const { press } = touchTarget({ view, width: start.width });
  await press(start.inputWire);
  await requireDiagram({ ready: frame => frame.inputTraced, failure: "Could not select a line before leaving Jive" });
  await press(start.zoomIn);
  const zoomed = await requireDiagram({ ready: frame => frame.scale > start.scale && frame.inputTraced, failure: "Could not zoom in before leaving Jive" });

  for (const place of ["page", "fullscreen"] as const) {
    if (place === "fullscreen") await press(start.expand);
    const before = await requireDiagram({
      ready: frame => frame.fullscreen === (place === "fullscreen") && frame.scale === zoomed.scale && frame.inputTraced && frame.hasRuntime,
      failure: "The " + place + " was not ready to leave",
    });
    const bounds = webViewIn(await capture(appearance + "-leaving-" + place));
    const pid = await processId();
    await markDiagram();
    await leaveJive();
    const check = fixture.holdSessionCheck();
    const startedAt = Date.now();
    await launch();
    const asked = await Promise.race([check.asked.then(() => true), Bun.sleep(30000).then(() => false)]);
    const during = webViewIn(await capture(appearance + "-checking-" + place));
    check.answer();
    if (!asked) throw new Error("Returning to Jive did not check the session");
    if (!bounds || !during || JSON.stringify(during) !== JSON.stringify(bounds)) {
      throw new Error("The " + place + " left the screen while the session was checked: " + JSON.stringify({ bounds, during }));
    }
    const after = await requireDiagram({
      ready: frame => frame.hasRuntime && frame.fullscreen === before.fullscreen && frame.inputTraced && frame.scale === before.scale &&
        Math.abs(frame.entry.x - before.entry.x) < 1 && Math.abs(frame.entry.y - before.entry.y) < 1,
      failure: "Returning to the " + place + " lost its zoom, position or selected line",
    });
    const result = await record("background, " + place, { pid }, startedAt);
    if (!result.sameProcess || !result.kept?.document || !result.kept.drawing) {
      throw new Error("Returning to the " + place + " drew the workflow again: " + JSON.stringify({ result, after }));
    }
    if (JSON.stringify(webViewIn(await capture(appearance + "-returned-" + place))) !== JSON.stringify(bounds)) {
      throw new Error("Returning to the " + place + " moved the page");
    }
  }

  const reopensHere = async (reopen: string) => {
    const xml = await capture(appearance + "-reopened-" + reopen);
    if (!centerOf(xml, "jive-sh") || !centerOf(xml, "commentAnswering")) throw new Error("Jive did not reopen on the workflow after " + reopen);
  };
  // Android can end a background app at any time to free memory. Its page is restored, but everything loads again.
  const alive = { pid: await processId() };
  await markDiagram();
  await leaveJive();
  const killBy = Date.now() + 30000;
  while (await processId() !== undefined && Date.now() < killBy) {
    await shell("am", "kill", app);
    await Bun.sleep(500);
  }
  if (await processId() !== undefined) throw new Error("Android did not end Jive in the background");
  let startedAt = Date.now();
  await launch();
  await requireDiagram({ ready: drawsInFrame, failure: "The workflow did not reopen after Android ended Jive" });
  await record("process ended", alive, startedAt);
  await reopensHere("process-ended");

  const updated = { pid: await processId() };
  await markDiagram();
  await leaveJive();
  fixture.offerUpdate();
  startedAt = Date.now();
  await launch();
  await awaitOta();
  await requireDiagram({ ready: drawsInFrame, failure: "The workflow did not reopen after an update" });
  await record("update", updated, startedAt);
  await reopensHere("update");
}

const spinning = (xml: string) => /class="android\.widget\.ProgressBar"/.test(xml);
const within = (wait: Promise<unknown>, milliseconds: number) => Promise.race([wait.then(() => true), Bun.sleep(milliseconds).then(() => false)]);
/** The workflow as its graph draws it, with or without the server's live counts. */
const drawn = (frame: DrawnDiagram) => frame.visibleShapes > 2 && frame.entryVisible;

/**
 * Keeps the open workflow through a lost connection, through being offline for longer than an access token lasts, and
 * through Android ending the app. Runs all three before failing, so one run says which of them hold.
 */
async function checkKept(appearance: "light" | "dark") {
  const results: Array<{ check: string; ok: boolean }> = [];
  const record = async (check: string, facts: object, ok: boolean) => {
    results.push({ check, ok, ...facts });
    console.log("Kept", JSON.stringify(results.at(-1)));
    await Bun.write(evidence + appearance + "-kept.json", JSON.stringify(results, null, 2));
  };
  const open = async (name: string) => {
    await shell("am", "force-stop", app);
    await launch();
    await requireDiagram({ ready: drawsInFrame, failure: "The workflow did not open before " + name });
    await markDiagram();
    return webViewIn(await capture(appearance + "-kept-before-" + name));
  };
  const read = async (name: string, bounds: Bounds | undefined) => {
    const xml = await capture(appearance + "-kept-" + name);
    const kept = await readMarks().catch(() => undefined);
    const inPlace = bounds !== undefined && JSON.stringify(webViewIn(xml)) === JSON.stringify(bounds);
    return { document: kept?.document === true, drawing: kept?.drawing === true, inPlace, spinner: spinning(xml) };
  };
  const untouched = (seen: Awaited<ReturnType<typeof read>>) => seen.document && seen.drawing && seen.inPlace && !seen.spinner;

  const beforeDrop = await open("reconnect");
  await leaveJive();
  fixture.dropConnections();
  const hold = fixture.holdAnswers({ http: false });
  await launch();
  const reconnected = await within(hold.asked, 40000);
  await Bun.sleep(2000);
  const during = await read("reconnecting", beforeDrop);
  hold.release();
  await Bun.sleep(4000);
  const after = await read("reconnected", beforeDrop);
  await record("reconnect", { reconnected, during, after }, reconnected && untouched(during) && untouched(after));

  fixture.setTokenSeconds(45);
  const beforeOffline = await open("offline");
  await adb("reverse", "--remove", "tcp:8765");
  fixture.dropConnections();
  await Bun.sleep(20000);
  const offline = await read("offline", beforeOffline);
  await leaveJive();
  await Bun.sleep(15000);
  const reads = fixture.memberReads();
  await adb("reverse", "tcp:8765", "tcp:8765");
  await launch();
  const recoverBy = Date.now() + 40000;
  while (fixture.memberReads() === reads && Date.now() < recoverBy) await Bun.sleep(300);
  const recovered = fixture.memberReads() > reads;
  await Bun.sleep(3000);
  const online = await read("online", beforeOffline);
  const expiredTokensSent = fixture.expiredTokens();
  await record("offline past the access token", { recovered, expiredTokensSent, offline, online },
    recovered && expiredTokensSent === 0 && untouched(offline) && untouched(online));
  fixture.setTokenSeconds(600);

  await open("process-ended");
  await leaveJive();
  const killBy = Date.now() + 30000;
  while (await processId() !== undefined && Date.now() < killBy) {
    await shell("am", "kill", app);
    await Bun.sleep(500);
  }
  if (await processId() !== undefined) throw new Error("Android did not end Jive in the background");
  const silence = fixture.holdAnswers({ http: true });
  const startedAt = Date.now();
  await launch();
  const first = await waitForDiagram(drawn).catch(() => undefined);
  const shownWithoutServers = first !== undefined && drawn(first);
  const drawnWithinMs = Date.now() - startedAt;
  const launched = await capture(appearance + "-kept-launched");
  if (shownWithoutServers) await markDiagram();
  silence.release();
  const live = await waitForDiagram(drawsInFrame).catch(() => undefined);
  const marks = await readMarks().catch(() => undefined);
  await capture(appearance + "-kept-live");
  // The last launch's line.
  const probe = [...(await text("logcat", "-d")).matchAll(/JIVE_STORAGE_PROBE (\{.*\})/g)].at(-1)?.[1];
  const storage = probe === undefined ? undefined : JSON.parse(probe) as { synchronous: { answered: boolean; value?: { fromLastLaunch: string; listed: boolean } }; asynchronous: { answered: boolean } };
  await record("process ended", { storage, shownWithoutServers, drawnWithinMs, spinner: spinning(launched), live: live !== undefined && drawsInFrame(live), marks },
    shownWithoutServers && marks?.document === true && live !== undefined && drawsInFrame(live)
      && storage?.synchronous.value?.fromLastLaunch === "saved" && storage.synchronous.value.listed && !storage.asynchronous.answered);

  const failed = results.filter(({ ok }) => !ok).map(({ check }) => check);
  if (failed.length > 0) throw new Error("The open workflow was not kept: " + failed.join(", ") + ". " + JSON.stringify(results));
}

try {
  await shell("wm", "size", "824x1830");
  await shell("wm", "density", "320");
  console.log(await shell("wm", "size"), await shell("wm", "density"), "(412 × 915 dp)");
  await adb("reverse", "tcp:8765", "tcp:8765");
  await adb("install", "-r", "android/app/build/outputs/apk/release/app-release.apk");
  await adb("logcat", "-c");
  for (const appearance of ["dark", "light"] as const) {
    const navigation = appearance === "dark" ? "threebutton" : "gestural";
    await shell("cmd", "overlay", "enable-exclusive", "--category", "com.android.internal.systemui.navbar." + navigation);
    if (appearance === "light") {
      await shell("wm", "size", "896x2000");
      await shell("wm", "density", "348");
    }
    fixture.configure(appearance);
    await checkDiagram(appearance);
    if (appearance === "dark") {
      await checkReopen(appearance);
      await checkKept(appearance);
    }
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
  await Bun.write(prefix + "diagram.json", JSON.stringify({ updateId: fixture.updateId(), graphReads, activityReads, diagram }, null, 2));
  console.log("Native workflow diagram", JSON.stringify({ graphReads, activityReads, diagram }));
  const xml = await shot("comment-answering");
  if (appearance === "light" && (!centerOf(xml, "jive-sh") || !centerOf(xml, "commentAnswering") || graphReads < 1)) {
    throw new Error("After force-stop, Jive did not reopen jive-sh › Workflows › commentAnswering without taps");
  }
  // Use the outer WebView's visible bounds, available even before the accessibility tree includes its controls.
  let webView = webViewIn(xml);
  const topHasFigure = webView !== undefined && diagram?.canvas !== undefined &&
    (webView.bottom - webView.top) / ((webView.right - webView.left) / diagram.width) - diagram.canvas.top >= visibleCanvasHeight;
  if (graphReads < 1 || activityReads < 1 || !drawsInFrame(diagram) || !topHasFigure || !webView || !diagram?.canvas || !diagram.zoomIn) {
    for (let step = 0; step < 5; step++) await shell("input", "swipe", "410", "1500", "410", "650", "350");
    await shot("comment-answering-figures");
    throw new Error("The registered commentAnswering diagram is absent from the top of the Android screen");
  }

  if (appearance === "light") {
    // Enter fullscreen from a partially scrolled page with the toolbar still visible.
    await shell("input", "swipe", String(webView.left / 2), "1100", String(webView.left / 2), "1010", "750");
    const moved = webViewIn(await shot("before-expand"));
    if (!moved || moved.top >= webView.top) throw new Error("Could not scroll the page before expanding");
    webView = moved;
  }

  if (!diagram.hasOutcomes || diagram.light !== (appearance === "light") ||
    (appearance === "light" ? !diagram.grouped : diagram.hasPanels)) {
    throw new Error("Unexpected " + appearance + " task outlets, account details or theme: " + JSON.stringify(diagram));
  }

  // Drive the native touch path. A DOM event alone would bypass the surrounding Android ScrollView.
  const { pixels, screenY, press } = touchTarget({ view: webView, width: diagram.width });
  const visibleBottom = (webView.bottom - webView.top) / pixels;
  if (!diagram.key) throw new Error("Missing Key control");
  await press(diagram.key);
  const withKey = await requireDiagram({
    ready: frame => frame.keyOpen && frame.keyBottom !== undefined && frame.keyBottom <= visibleBottom + 1,
    failure: "The open key did not fit the visible WebView",
  });
  if (withKey.canvas?.top !== diagram.canvas.top || withKey.startCenter?.y !== diagram.startCenter?.y) {
    throw new Error("Opening the embedded key moved the workflow");
  }
  await shot("key-overlay");
  await press(diagram.key);
  await requireDiagram({ ready: frame => !frame.keyOpen, failure: "The embedded key did not close" });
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

  if (!zoomed.nextStart) throw new Error("Missing Next start control");
  await press(zoomed.nextStart);
  const isCentered = (frame: DrawnDiagram) => symbolCentered({ frame, visibleBottom, scale: zoomed.scale, symbol: "startCenter" });
  const centered = await waitForDiagram(isCentered);
  await Bun.write(prefix + "start-centered.json", JSON.stringify({ visibleBottom, centered }, null, 2));
  if (!centered || !isCentered(centered) || webViewIn(await shot("start-centered"))?.top !== webView.top) {
    throw new Error("Next start did not center the start at the current zoom without scrolling the page");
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
    await requireDiagram({ ready: frame => frame.groupOpen, failure: "Missing model group table or active allowance" });
    await shot("active-model");
    await checkOverDiagram(appearance);
  }
}
