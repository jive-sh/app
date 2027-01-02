import { Array as Arr, Option, pipe, Schema } from "effect";
import { LONG_ABSENCE_MS } from "../../src/appUpdate/appUpdate";
import { bundle } from "../support/bundle";
import {
  CONNECTION_TYPE,
  PERMISSION_ROWS,
  SECOND_ACCOUNT_ID,
  SECOND_ACCOUNT_ROW,
  SETUP_ACCOUNT,
  SETUP_ACCOUNT_ID,
  SETUP_ACCOUNT_ROW,
  setupAccountGroups,
  VERIFY_SSH_KEYS,
} from "../support/connectorSetup";
import { log, logError } from "../support/log";
import { rowTextProblems, type Bounds } from "../support/rowText";
import { createAdbClient } from "./adb";
import {
  DEFAULT_CLEAR_CHECK_POLL_MS,
  DEFAULT_CLEAR_CHECK_POLLS,
  DEFAULT_CLEAR_TAP_ATTEMPTS,
  DEFAULT_POST_SWIPE_SETTLE_MS,
  DEFAULT_TAP_DURATION_MS,
  stationaryTapArgs,
  tapEmptyCanvasToClearPath,
} from "./canvasTap";
import { Frame, Marks, type DrawnDiagram, type Point } from "./drawnDiagram";
import { INSPECTED_TEXTS, startFixture } from "./fixture";
import { shownRows } from "./shownRows";

type Appearance = "light" | "dark";

const evidence = ".e2e/android-workflows/evidence/";
const app = "sh.jive.app";
const fixture = startFixture();
const device = createAdbClient({ timeoutSeconds: 60, diagnosticsPath: evidence + "adb-diagnostics.log" });

const adb = device.bytes;
const text = device.text;
const shell = device.shell;
/** Keeps a picture and the texts of the screen. Throws when a step's panel couldn't load, even one that is below the screen. */
const capture = async (name: string) => {
  // Wait for Android to publish the accessibility tree for the new frame before taking its screenshot.
  const xml = await tree();
  await Bun.write(evidence + name + ".xml", xml);
  await Bun.write(evidence + name + ".png", await adb("exec-out", "screencap", "-p"));
  const maybeProblem = getMatch(xml, /Could not read [^"]*/);
  if (Option.isSome(maybeProblem)) throw new Error("The workflow's page says in " + name + ": " + maybeProblem.value);
  return xml;
};

async function tree() {
  // During a WebView resize uiautomator can leave the previous screen's dump untouched.
  const file = "/sdcard/workflow-fixture.xml";
  let xml = "";
  for (let attempt = 0; attempt < 3 && !xml.includes("</hierarchy>"); attempt++) {
    await shell("rm", "-f", file);
    await shell("uiautomator", "dump", file).catch(() => {});
    xml = await shell("cat", file).catch(() => "");
  }
  return xml;
}

/** Keeps what a check read beside the screenshots. */
const keep = (name: string, facts: unknown) =>
  Bun.write(
    evidence + name,
    JSON.stringify(facts, (_, value: unknown) => value, 2),
  );

/** What a check needs next. Throws, with its name, when the screen doesn't show it. */
const need = <A>(maybeFound: Option.Option<A>, what: string): A => Option.getOrThrowWith(maybeFound, () => new Error("Missing " + what));
/** The first part of a text that a pattern fits. */
const getMatch = (within: string, pattern: RegExp): Option.Option<string> => Option.map(Option.fromNullOr(pattern.exec(within)), ([whole]) => whole);
const getEdges = Schema.decodeUnknownOption(Schema.Tuple([Schema.Number, Schema.Number, Schema.Number, Schema.Number]));

/** The four edges a pattern finds, none for an element without a size. */
const boundsIn = (within: string, pattern: RegExp): Option.Option<Bounds> =>
  pipe(
    getMatch(within, pattern),
    Option.flatMap((edges) => getEdges(Array.from(edges.matchAll(/\d+/g), ([digits]) => Number(digits)))),
    Option.map(([left, top, right, bottom]) => ({ left, top, right, bottom })),
    Option.filter(({ left, top, right, bottom }) => right > left && bottom > top),
  );
const boundsOf = (node: string) => boundsIn(node, /bounds="\[\d+,\d+\]\[\d+,\d+\]"/);
/** The bounds of the first element of the screen that a pattern fits. */
const nodeBounds = (xml: string, node: RegExp) => Option.flatMap(getMatch(xml, node), boundsOf);
const webViewIn = (xml: string) => nodeBounds(xml, /<node [^>]*class="android\.webkit\.WebView"[^>]*>/);
const isSame = (one: Bounds, other: Bounds) => one.left === other.left && one.top === other.top && one.right === other.right && one.bottom === other.bottom;
/** Whether the page is scrolled as far as when its WebView had these bounds. */
const isScrolledAs = (xml: string, before: Bounds) => Option.exists(webViewIn(xml), ({ top }) => top === before.top);

function touchTarget({ view, width }: { readonly view: Bounds; readonly width: number }) {
  const pixels = (view.right - view.left) / width;
  const screenY = (y: number) => String(Math.round(view.top + y * pixels));
  const screenX = (x: number) => String(Math.round(view.left + x * pixels));
  const press = (point: Point) => shell(...stationaryTapArgs({ x: screenX(point.x), y: screenY(point.y), durationMs: DEFAULT_TAP_DURATION_MS }));
  return { pixels, screenX, screenY, press };
}
const targetIn = (xml: string, frame: DrawnDiagram) => touchTarget({ view: need(webViewIn(xml), "the workflow on the Android screen"), width: frame.width });

/** The middle of the element with this label, or with a label that goes on after it and a comma. */
const centerOf = (xml: string, label: string): Option.Option<Point> =>
  pipe(
    Array.from(xml.matchAll(/<node [^>]*>/g), ([node]) => node),
    Arr.filter((node) => ["text", "content-desc"].some((name) => node.includes(`${name}="${label}"`) || node.includes(`${name}="${label}, `))),
    Arr.map(boundsOf),
    Arr.getSomes,
    Arr.head,
    Option.map(({ left, top, right, bottom }) => ({ x: Math.round((left + right) / 2), y: Math.round((top + bottom) / 2) })),
  );
const shows = (xml: string, label: string) => Option.isSome(centerOf(xml, label));
/** Whether the screen is the workflow's page, under its organization's header. */
const isWorkflowPage = (xml: string) => shows(xml, "jive-sh") && shows(xml, "commentAnswering");
const tapAt = ({ x, y }: Point) => shell("input", "tap", String(x), String(y));

async function tap(label: string) {
  const deadline = Date.now() + 25000;
  while (Date.now() < deadline) {
    const xml = await tree();
    const maybeCenter = centerOf(xml, label);
    if (Option.isSome(maybeCenter)) {
      await tapAt(maybeCenter.value);
      return;
    }
    const maybeCloseLauncher = label === "Organizations" && xml.includes("Pixel Launcher isn") ? centerOf(xml, "Close app") : Option.none();
    if (Option.isSome(maybeCloseLauncher)) {
      await tapAt(maybeCloseLauncher.value);
      log("Dismissed the emulator's Pixel Launcher error dialog");
    }
    await Bun.sleep(400);
  }
  throw new Error("The Android screen never showed " + label);
}

const activity = app + "/.MainActivity";
const launch = () => shell("am", "start", "-W", "-n", activity);

async function awaitCheckIn(arrived: () => boolean, what: string) {
  const deadline = Date.now() + 90000;
  while (!arrived() && Date.now() < deadline) await Bun.sleep(300);
  if (!arrived()) throw new Error("The emulator never checked in " + what + " fixture OTA " + fixture.updateId());
}
const awaitOta = () => awaitCheckIn(fixture.isRunningUpdate, "on");
/** Waits until Jive has downloaded the update and goes on with the code that it runs. */
const awaitDownloadedOta = () => awaitCheckIn(fixture.isUpdateWaiting, "with the downloaded");

/** The answer to `Runtime.evaluate`. DevTools' own refusal has an `error` instead of a `result`, and stops the check here. */
const readEvaluated = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      result: Schema.Struct({
        result: Schema.Struct({ value: Schema.optionalKey(Schema.Unknown) }),
        maybeThrown: Schema.OptionFromOptionalKey(Schema.Struct({ exception: Schema.Struct({ description: Schema.String }) })),
      }).pipe(Schema.encodeKeys({ maybeThrown: "exceptionDetails" })),
    }),
  ),
);

async function evaluate(socketAddress: string, expression: string): Promise<unknown> {
  const answer = await new Promise<string>((resolve, reject) => {
    const socket = new WebSocket(socketAddress);
    const timer = setTimeout(() => {
      socket.close();
      reject(new Error("WebView DevTools did not answer"));
    }, 5000);
    socket.onopen = () => socket.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params: { expression, returnByValue: true } }));
    // It says nothing but this answer, because no kind of event was asked for.
    socket.onmessage = (event) => {
      clearTimeout(timer);
      socket.close(1000);
      resolve(String(event.data));
    };
    socket.onerror = () => {
      clearTimeout(timer);
      reject(new Error("Could not connect to WebView DevTools"));
    };
  });
  const {
    result: { result, maybeThrown },
  } = readEvaluated(answer);
  if (Option.isSome(maybeThrown)) throw new Error("The WebView's page threw: " + maybeThrown.value.exception.description);
  return result.value;
}

/** The app's process, none while it doesn't run. */
const getProcessId = async () =>
  Arr.head(
    (await shell("pidof " + app + " || true"))
      .trim()
      .split(/\s+/)
      .filter((id) => id !== ""),
  );

const readPages = Schema.decodeUnknownSync(Schema.Array(Schema.Struct({ url: Schema.String, webSocketDebuggerUrl: Schema.String })));

/** Calls one of `readDiagram.ts`'s functions in the diagram's page, which gets that file the first time. */
async function callInDiagram(name: "read" | "mark" | "marks" | "switchToNextStart"): Promise<unknown> {
  const endpoint = "webview_devtools_remote_" + need(await getProcessId(), "the app's process");
  await device.forward("tcp:9222", "localabstract:" + endpoint);
  try {
    const pages = readPages(
      await fetch("http://127.0.0.1:9222/json", {
        headers: { connection: "close" },
        signal: AbortSignal.timeout(3000),
      }).then((response) => response.json()),
    );
    const maybePage = pipe(
      Arr.findFirst(pages, ({ url }) => url.startsWith("file:")),
      Option.orElse(() => Arr.head(pages)),
    );
    const { webSocketDebuggerUrl } = need(maybePage, "a page in the app's WebView");
    if ((await evaluate(webSocketDebuggerUrl, "'jiveDiagram' in window")) !== true)
      await evaluate(webSocketDebuggerUrl, await bundle("../android-workflows/readDiagram.ts", "iife"));
    return await evaluate(webSocketDebuggerUrl, `window.jiveDiagram.${name}()`);
  } catch (error) {
    device.invalidateForward("tcp:9222");
    throw error;
  }
}

const readFrame = Schema.decodeUnknownSync(Frame);
const readFrameMarks = Schema.decodeUnknownSync(Marks);
const inspectDiagram = async () => readFrame(await callInDiagram("read"));
const markDiagram = () => callInDiagram("mark");
const readMarks = async () => readFrameMarks(await callInDiagram("marks"));
/** A frame as the evidence keeps it. */
const written = Schema.encodeSync(Frame);

const visibleCanvasHeight = 120;

// Wait for Expo to match the document height before using screen coordinates for gestures.
const drawsInFrame = (diagram: DrawnDiagram) =>
  diagram.hasRuntime &&
  diagram.mode === "In progress" &&
  Math.abs(diagram.height - diagram.bodyHeight) <= 1 &&
  diagram.entryVisible &&
  Option.exists(diagram.maybeEntry, ({ x }) => x >= 0) &&
  Option.exists(
    diagram.maybeStartCenter,
    ({ x, y }) => x >= diagram.canvas.left && x <= diagram.canvas.right && y >= diagram.canvas.top && y <= diagram.canvas.bottom,
  ) &&
  diagram.visibleShapes > 2 &&
  !diagram.nativeScroll &&
  diagram.canvas.height >= visibleCanvasHeight &&
  diagram.canvas.width > 0;

/** The first frame that is ready within a minute, none when there was no such frame, and the last frame read either way. */
async function waitForDiagram(ready: (diagram: DrawnDiagram) => boolean) {
  const deadline = Date.now() + 60000;
  let maybeLatest = Option.none<Frame>();
  while (Date.now() < deadline) {
    try {
      const frame = await inspectDiagram();
      maybeLatest = Option.some(frame);
      if (frame.kind === "drawn" && ready(frame)) return { maybeReady: Option.some(frame), maybeLatest };
    } catch (error) {
      log(String(error));
    }
    await Bun.sleep(500);
  }
  return { maybeReady: Option.none<DrawnDiagram>(), maybeLatest };
}

async function requireDiagram({ ready, failure }: { readonly ready: (frame: DrawnDiagram) => boolean; readonly failure: string }) {
  const { maybeReady, maybeLatest } = await waitForDiagram(ready);
  return Option.getOrThrowWith(maybeReady, () => new Error(failure + ". Last frame: " + JSON.stringify(Option.toArray(Option.map(maybeLatest, written)))));
}

async function clearPathByTappingEmptyCanvas({
  before,
  isCleared,
  press,
  failure,
}: {
  readonly before: DrawnDiagram;
  readonly isCleared: (frame: DrawnDiagram) => boolean;
  readonly press: () => Promise<unknown>;
  readonly failure: string;
}): Promise<DrawnDiagram> {
  const result = await tapEmptyCanvasToClearPath({
    before,
    isCleared,
    press,
    readFrame: async () => {
      try {
        const frame = await inspectDiagram();
        return frame.kind === "drawn" ? Option.some(frame) : Option.none();
      } catch (error) {
        log(String(error));
        return Option.none();
      }
    },
    sleep: (milliseconds) => Bun.sleep(milliseconds),
    log,
    postSwipeSettleMs: DEFAULT_POST_SWIPE_SETTLE_MS,
    maxAttempts: DEFAULT_CLEAR_TAP_ATTEMPTS,
    pollsPerAttempt: DEFAULT_CLEAR_CHECK_POLLS,
    pollMs: DEFAULT_CLEAR_CHECK_POLL_MS,
  });
  if (!result.cleared) {
    throw new Error(
      `${failure} (${result.reason}, attempts=${result.attempts}, deliveredClick=${String(result.deliveredClick)}). Last frame: ${JSON.stringify([written(result.lastFrame)])}`,
    );
  }
  return result.lastFrame;
}

/** Wait for native controls, which the app draws outside the WebView. */
async function awaitComments(shown: boolean, name: string) {
  const deadline = Date.now() + 25000;
  while (Date.now() < deadline) {
    if (shows(await tree(), "Close comments") === shown) return await capture(name);
    await Bun.sleep(400);
  }
  await capture(name);
  throw new Error("Comments never " + (shown ? "appeared on" : "left") + " the screen in " + name);
}

/** Keeps a picture of the first screen that is ready. */
async function awaitScreen({ ready, name, failure }: { readonly ready: (xml: string) => boolean; readonly name: string; readonly failure: string }) {
  const deadline = Date.now() + 25000;
  while (Date.now() < deadline) {
    if (ready(await tree())) return await capture(name);
    await Bun.sleep(400);
  }
  await capture(name);
  throw new Error(failure);
}

/** Whether a symbol is halfway down the part of the canvas that shows. */
const isHalfwayDown = ({
  frame: { canvas },
  visibleBottom,
  maybeCenter,
}: {
  readonly frame: DrawnDiagram;
  readonly visibleBottom: number;
  readonly maybeCenter: Option.Option<Point>;
}) => Option.exists(maybeCenter, ({ y }) => Math.abs(y - (canvas.top + Math.min(canvas.bottom, visibleBottom)) / 2) < 1);

function symbolCentered({
  frame,
  visibleBottom,
  scale,
  maybeCenter,
}: {
  readonly frame: DrawnDiagram;
  readonly visibleBottom: number;
  readonly scale: number;
  readonly maybeCenter: Option.Option<Point>;
}) {
  const { canvas } = frame;
  return (
    frame.hasRuntime &&
    !frame.nativeScroll &&
    frame.scale === scale &&
    Option.exists(maybeCenter, ({ x }) => Math.abs(x - canvas.left - canvas.width / 2) < 1) &&
    isHalfwayDown({ frame, visibleBottom, maybeCenter })
  );
}

/** How far down the first step has moved from one frame to another. */
const movedDown = (from: DrawnDiagram, to: DrawnDiagram) => need(to.maybeEntry, "the first step").y - need(from.maybeEntry, "the first step before").y;
/** Whether the start is as far down as in another frame. */
const startsLevelWith = (frame: DrawnDiagram, other: DrawnDiagram) =>
  need(frame.maybeStartCenter, "the start").y === need(other.maybeStartCenter, "the start before").y;
/** Whether the first step is where it was in another frame. */
const isPlacedAs = (frame: DrawnDiagram, before: DrawnDiagram) =>
  Option.exists(Option.all([frame.maybeEntry, before.maybeEntry]), ([entry, was]) => Math.abs(entry.x - was.x) < 1 && Math.abs(entry.y - was.y) < 1);

// Read the OS bar edges independently of the app. The app's own header and scrolling page can also be inset twice.
async function systemBounds(appearance: Appearance): Promise<Bounds> {
  const display = await shell("dumpsys", "window", "displays");
  await Bun.write(evidence + appearance + "-display.txt", display);
  const bar = (name: "statusBars" | "navigationBars") => need(visibleFrame(display, name), "Android " + name + " bounds");
  const status = bar("statusBars");
  const navigation = bar("navigationBars");
  return { left: status.left, right: status.right, top: status.bottom, bottom: navigation.top };
}

/** Where Android draws one of its own windows, none while it is hidden. */
const visibleFrame = (display: string, type: "statusBars" | "navigationBars" | "ime") =>
  pipe(
    Arr.findFirst(display.split("\n"), (row) => row.includes("type=" + type + " ") && row.includes("visible=true")),
    Option.flatMap((row) => boundsIn(row, /frame=\[\d+,\d+\]\[\d+,\d+\]/i)),
  );

async function checkFullscreen({
  appearance,
  xml,
  webView,
  traced,
}: {
  readonly appearance: Appearance;
  readonly xml: string;
  readonly webView: Bounds;
  readonly traced: DrawnDiagram;
}) {
  const screen = await systemBounds(appearance);
  const header = need(nodeBounds(xml, /<node [^>]*content-desc="Sections"[^>]*>/), "the page's header");
  const scroll = need(nodeBounds(xml, /<node [^>]*class="android\.widget\.ScrollView"[^>]*>/), "the page's scroll view");
  if (Math.abs(header.top - screen.top) > 1 || Math.abs(scroll.bottom - screen.bottom) > 1) {
    throw new Error("Android page did not match its system bars: " + JSON.stringify({ screen, header, scroll }));
  }
  const embedded = touchTarget({ view: webView, width: traced.width });
  const fills = (maybeView: Option.Option<Bounds>, target: Bounds) =>
    Option.exists(
      maybeView,
      (view) =>
        Math.abs(view.top - target.top) <= 1 &&
        Math.abs(view.bottom - target.bottom) <= 1 &&
        Math.abs(view.left - target.left) <= 1 &&
        Math.abs(view.right - target.right) <= 1,
    );
  /**
   * For Next start pressed together with Expand or Exit fullscreen. Only how far down the start is: the renderer can lay the
   * steps out for the new width after it has centered the start, which moves them sideways.
   */
  const requireStart = ({ visibleBottom, after }: { readonly visibleBottom: number; readonly after: string }) =>
    requireDiagram({
      ready: (frame) => frame.hasRuntime && isHalfwayDown({ frame, visibleBottom, maybeCenter: frame.maybeStartCenter }),
      failure: "Next start did not center the start in the part of the workflow that shows after " + after,
    });
  let page = traced;
  for (const use of ["controls", "taps"] as const) {
    if (use === "controls") await embedded.press(need(page.maybeExpand, "Expand workflow control"));
    else await callInDiagram("switchToNextStart");
    const full = await requireDiagram({
      ready: (frame) =>
        frame.fullscreen &&
        frame.hasRuntime &&
        frame.inputTraced &&
        frame.scale === page.scale &&
        Math.abs(frame.width * embedded.pixels - (screen.right - screen.left)) <= embedded.pixels &&
        Math.abs(frame.height * embedded.pixels - (screen.bottom - screen.top)) <= embedded.pixels,
      failure: "Expanding did not fill the Android viewport at the selected zoom and path",
    });
    const maybeView = webViewIn(await capture(appearance + "-fullscreen-" + use));
    await keep(appearance + "-fullscreen-" + use + ".json", { screen, view: Option.toArray(maybeView), full: written(full) });
    if (
      !fills(maybeView, screen) ||
      full.nativeScroll ||
      Math.abs(full.canvas.width - full.width) > 2 ||
      Math.abs(full.canvas.bottom - full.height) > 2 ||
      full.canvas.height <= (webView.bottom - webView.top) / embedded.pixels
    ) {
      throw new Error("The expanded canvas did not use the space between Android's system bars");
    }
    const control = need(full.maybeExitFullscreen, "Exit fullscreen control");
    if (control.x < full.width - 40 || control.x >= full.width || control.y <= 0 || control.y > 40) {
      throw new Error("Exit fullscreen was not visible at the top right");
    }
    const expanded = touchTarget({ view: need(maybeView, "the fullscreen WebView"), width: full.width });
    let scale = full.scale;
    if (use === "controls") {
      const key = need(full.maybeKey, "fullscreen Key control");
      if (full.keyOpen) throw new Error("Expected a closed workflow key");
      await expanded.press(key);
      const opened = await requireDiagram({ ready: (frame) => frame.keyOpen, failure: "Key did not open" });
      if (
        opened.canvas.top !== full.canvas.top ||
        opened.canvas.height !== full.canvas.height ||
        !startsLevelWith(opened, full) ||
        !opened.inputTraced ||
        opened.scale !== full.scale
      ) {
        throw new Error("Opening Key shifted the canvas or lost the selected path");
      }
      await capture(appearance + "-key");
      await expanded.press(key);
      await requireDiagram({ ready: (frame) => !frame.keyOpen, failure: "Key did not close" });
      const x = expanded.screenX(full.width / 2);
      const y = full.canvas.top + 20;
      await shell("input", "swipe", x, expanded.screenY(y), x, expanded.screenY(y + 80), "350");
      const moved = await requireDiagram({
        ready: (frame) => frame.fullscreen && !frame.dragging && frame.inputTraced && movedDown(full, frame) > 20,
        failure: "Panning in fullscreen did not move the selected graph",
      });
      await clearPathByTappingEmptyCanvas({
        before: moved,
        isCleared: (frame) => frame.fullscreen && frame.hasRuntime && !frame.inputTraced,
        press: () => expanded.press({ x: full.width / 2, y }),
        failure: "Fullscreen selection did not clear",
      });
      const zoomIn = need(moved.maybeZoomIn, "fullscreen zoom control");
      await expanded.press(need(moved.maybeInputWire, "fullscreen line"));
      await requireDiagram({ ready: (frame) => frame.fullscreen && frame.inputTraced, failure: "Tapping a line in fullscreen did not select it" });
      await expanded.press(zoomIn);
      const zoomed = await requireDiagram({
        ready: (frame) => frame.fullscreen && frame.inputTraced && frame.scale > full.scale,
        failure: "Zoom in did not enlarge the selected graph in fullscreen",
      });
      scale = zoomed.scale;
      await expanded.press(need(zoomed.maybeNextEnd, "fullscreen Next end control"));
      await requireDiagram({
        ready: (frame) =>
          frame.fullscreen && frame.inputTraced && symbolCentered({ frame, visibleBottom: full.height, scale, maybeCenter: frame.maybeEndCenter }),
        failure: "Next end did not center the first end at the current zoom in fullscreen",
      });
      await capture(appearance + "-fullscreen-centered");
    } else {
      const stays = (after: string, ready: (frame: DrawnDiagram) => boolean) =>
        requireDiagram({
          ready: (frame) =>
            frame.fullscreen &&
            frame.hasRuntime &&
            frame.scale === scale &&
            Math.abs(frame.height * expanded.pixels - (screen.bottom - screen.top)) <= expanded.pixels &&
            ready(frame),
          failure: "The workflow did not stay fullscreen at the same zoom after " + after,
        });
      // The first visit left an end in the center. Next start has brought the first task back without changing the zoom.
      const started = await requireStart({ visibleBottom: full.height, after: "expanding" });
      await keep(appearance + "-fullscreen-start-centered.json", written(started));
      const { maybeInputWire } = await stays("Next start", (frame) => [frame.maybeTask, frame.maybeLabel, frame.maybeInputWire].every(Option.isSome));
      const inputWire = need(maybeInputWire, "a line to tap in fullscreen");
      for (const { kind, find } of [
        { kind: "task", find: (frame: DrawnDiagram) => frame.maybeTask },
        { kind: "label", find: (frame: DrawnDiagram) => frame.maybeLabel },
      ]) {
        await expanded.press(need(find(await stays("the previous step", () => true)), "a " + kind + " to tap in fullscreen"));
        const opened = await awaitComments(true, appearance + "-fullscreen-" + kind);
        const close = need(centerOf(opened, "Close comments"), "Close comments");
        if (close.y <= screen.top || close.y >= screen.bottom || !fills(webViewIn(opened), screen)) {
          throw new Error("Comments on a " + kind + " did not open over the fullscreen workflow");
        }
        await stays("tapping a " + kind, () => true);
        await back();
        await awaitComments(false, appearance + "-fullscreen-" + kind + "-closed");
        await stays("closing the comments on a " + kind, () => true);
      }
      await expanded.press(inputWire);
      await stays("tapping a line", (frame) => frame.inputTraced);
      await back();
      await back();
      await Bun.sleep(1000);
      await stays("Back with nothing open", (frame) => frame.inputTraced);
    }
    if (use === "controls") await expanded.press(control);
    else await callInDiagram("switchToNextStart");
    page = await requireDiagram({
      ready: (frame) =>
        !frame.fullscreen &&
        Option.isSome(frame.maybeExpand) &&
        frame.hasRuntime &&
        frame.inputTraced &&
        frame.scale === scale &&
        frame.width === traced.width &&
        Math.abs(frame.height - frame.bodyHeight) <= 1,
      failure: "Leaving fullscreen after " + use + " lost the diagram, zoom or selection",
    });
    const returned = await capture(appearance + "-exit-" + use);
    if (!fills(webViewIn(returned), webView) || !isWorkflowPage(returned)) {
      throw new Error("Leaving fullscreen after " + use + " did not restore the original workflow and scroll position");
    }
    if (use === "taps") {
      const started = await requireStart({ visibleBottom: (webView.bottom - webView.top) / embedded.pixels, after: "leaving fullscreen" });
      await keep(appearance + "-exit-start-centered.json", written(started));
    }
  }
  await embedded.press(need(page.maybeResetZoom, "Reset zoom after leaving fullscreen"));
  return await requireDiagram({
    ready: (frame) => drawsInFrame(frame) && frame.inputTraced && frame.scale === traced.scale,
    failure: "Could not return to the selected input path after leaving fullscreen",
  });
}

/** Bring a part of the diagram into view by hand. Leave space above it for the subscription of a model chip. */
async function panTo({
  initial,
  view,
  find,
  name,
}: {
  readonly initial: DrawnDiagram;
  readonly view: Bounds;
  readonly find: (frame: DrawnDiagram) => Option.Option<Point>;
  readonly name: string;
}) {
  const { canvas, width } = initial;
  const { pixels, screenX, screenY } = touchTarget({ view, width });
  const bottom = Math.min(canvas.bottom, (view.bottom - view.top) / pixels);
  const x = (canvas.left + canvas.right) / 2;
  const y = (canvas.top + bottom) / 2;
  const stroke = (distance: number, length: number) => Math.sign(distance) * Math.min(Math.abs(distance), length * 0.7);
  let frame = initial;
  for (let attempt = 0; ; attempt++) {
    const target = need(find(frame), name);
    const dx = stroke(x - target.x, canvas.width);
    const dy = stroke(bottom - 62 - target.y, bottom - canvas.top);
    if (Math.abs(dx) < 16 && Math.abs(dy) < 16) return frame;
    if (attempt === 8) throw new Error("Could not pan to " + name);
    await shell("input", "swipe", screenX(x - dx / 2), screenY(y - dy / 2), screenX(x + dx / 2), screenY(y + dy / 2), "450");
    const before = frame;
    let last = before;
    frame = await requireDiagram({
      // The swipe can still be moving in the first frame that shows it.
      ready: (next) => {
        const still = isPlacedAs(next, last);
        last = next;
        return still && !next.nativeScroll && !isPlacedAs(next, before);
      },
      failure: "The diagram did not follow the swipe toward " + name,
    });
  }
}

const back = () => shell("input", "keyevent", "KEYCODE_BACK");
const keyboardTop = async () => Option.map(visibleFrame(await shell("dumpsys", "window", "displays"), "ime"), ({ top }) => top);
async function awaitKeyboard(shown: boolean) {
  const deadline = Date.now() + 25000;
  while (Option.isSome(await keyboardTop()) !== shown && Date.now() < deadline) await Bun.sleep(400);
}
/** Taps the box for a new comment and waits for Android's keyboard. */
async function openCommentBox(comments: string) {
  // The emulator has a hardware keyboard, which hides Android's own unless it is asked for.
  await shell("settings", "put", "secure", "show_ime_with_hard_keyboard", "1");
  await tapAt(need(centerOf(comments, "New comment"), "a comment box on the screen"));
  await awaitKeyboard(true);
}

/**
 * Types in the open comments with Android's keyboard up, which must not cover the box. Back then closes only the keyboard,
 * and the next one the comments. Returns the screen without them.
 */
async function typeAndGoBack({
  comments,
  name,
  whileTyping,
}: {
  /** The screen with the comments open. */
  readonly comments: string;
  readonly name: string;
  readonly whileTyping: (xml: string) => Promise<unknown>;
}) {
  await openCommentBox(comments);
  await shell("input", "text", "Which%sexample");
  const typed = await awaitScreen({
    name: name + "-typing",
    ready: (xml) => xml.includes('text="Which example"'),
    failure: "The comment box did not take the typed text",
  });
  const keyboard = need(await keyboardTop(), "Android's keyboard");
  const field = need(nodeBounds(typed, /<node [^>]*text="Which example"[^>]*>/), "the comment box with the typed text");
  await keep(name + "-typing.json", { keyboard, field });
  if (field.bottom > keyboard) throw new Error("The keyboard covered the comment box: " + JSON.stringify({ keyboard, field }));
  await whileTyping(typed);
  await back();
  await awaitKeyboard(false);
  if (!(await capture(name + "-typed")).includes('text="Which example"')) throw new Error("Closing the keyboard lost the comment");
  await back();
  return await awaitComments(false, name + "-comments-closed");
}

/** Uses the model tooltip, the comment box with Android's keyboard, and a sub-workflow without leaving fullscreen. */
async function checkOverDiagram(appearance: Appearance) {
  const shot = (name: string) => capture(appearance + "-over-" + name);
  const embedded = await requireDiagram({
    ready: (frame) => frame.groupOpen && Option.isSome(frame.maybeTooltip) && Option.isSome(frame.maybeExpand),
    failure: "No open model tooltip to expand",
  });
  const embeddedTooltip = need(embedded.maybeTooltip, "the model tooltip");
  await targetIn(await tree(), embedded).press(need(embedded.maybeExpand, "Expand workflow control"));
  const expanded = ({ fullscreen, groupOpen, width, height, maybeTooltip, canvas, hasRuntime, maybeActiveChip }: DrawnDiagram) =>
    fullscreen &&
    hasRuntime &&
    groupOpen &&
    width > embedded.width &&
    Option.exists(
      maybeTooltip,
      (tooltip) =>
        Option.exists(maybeActiveChip, (chip) => (tooltip.side === "above" && tooltip.bottom < chip.y) || (tooltip.side === "below" && tooltip.top > chip.y)) &&
        Math.abs(tooltip.width - embeddedTooltip.width) < 1 &&
        tooltip.left >= 0 &&
        tooltip.right <= width &&
        tooltip.top >= canvas.top &&
        tooltip.bottom <= height,
    );
  await requireDiagram({ ready: expanded, failure: "The model tooltip did not stay open and in view beside its group in fullscreen" });
  // The Android host can finish resizing after the first wider frame. Compare against the view just before the tap.
  const screen = await shot("model-tooltip");
  const full = await requireDiagram({ ready: expanded, failure: "The subscription did not stay open through the fullscreen resize" });
  await keep(appearance + "-over-before-tap.json", written(full));
  const { press, screenX, screenY } = targetIn(screen, full);
  await press(need(full.maybeFirstChip, "the first model chip"));
  const first = await requireDiagram({
    ready: (frame) => frame.fullscreen && frame.grouped && frame.firstAccountOpen && frame.scale === full.scale && isPlacedAs(frame, full),
    failure: "Tapping the first account did not show its limits with the second account still active",
  });
  await shot("first-account");
  await press(need(first.maybeActiveChip, "the active model chip"));
  const restored = await requireDiagram({
    ready: (frame) => frame.fullscreen && frame.grouped && frame.groupOpen && frame.scale === full.scale && isPlacedAs(frame, full),
    failure: "Tapping the active account did not restore its limits in place",
  });
  const { canvas } = full;
  const tooltip = need(restored.maybeTooltip, "the model tooltip in fullscreen");
  await keep(appearance + "-over-model-tooltip.json", { tooltip, canvas, width: full.width });
  await press(need(full.maybeZoomIn, "Zoom in beside the model tooltip"));
  const zoomed = await requireDiagram({ ready: (frame) => frame.scale > full.scale && frame.groupOpen, failure: "Zooming closed the model tooltip" });
  const zoomedTooltip = need(zoomed.maybeTooltip, "the zoomed model tooltip");
  if (Math.abs(zoomedTooltip.width / tooltip.width - zoomed.scale / full.scale) > 0.02) throw new Error("The model tooltip did not zoom with the diagram");
  const x = screenX(full.width / 2);
  await shell("input", "swipe", x, screenY(canvas.top + 40), x, screenY(canvas.top + 120), "350");
  await requireDiagram({
    ready: (frame) => {
      const moved = movedDown(zoomed, frame);
      return frame.groupOpen && moved > 20 && Option.exists(frame.maybeTooltip, ({ top }) => Math.abs(top - zoomedTooltip.top - moved) < 1);
    },
    failure: "The model tooltip did not move with the diagram",
  });
  await shot("model-tooltip-panned");
  await back();
  const closed = await requireDiagram({ ready: (frame) => !frame.groupOpen && frame.fullscreen, failure: "Back did not close only the model tooltip" });
  await press(need(closed.maybeResetZoom, "Reset zoom in fullscreen"));
  const start = await requireDiagram({
    ready: (frame) => frame.scale === full.scale && Option.isSome(frame.maybeTask),
    failure: "No task to tap in fullscreen",
  });

  await press(need(start.maybeTask, "a task in fullscreen"));
  await typeAndGoBack({
    comments: await awaitComments(true, appearance + "-over-comments"),
    name: appearance + "-over",
    whileTyping: () => requireDiagram({ ready: (frame) => frame.fullscreen, failure: "Typing a comment left fullscreen" }),
  });
  const uncovered = await requireDiagram({
    ready: (frame) => frame.fullscreen && frame.height === start.height,
    failure: "Closing the comments did not restore the fullscreen workflow",
  });

  // The step that runs a workflow can be past the edge of a phone.
  const reached = await panTo({
    initial: uncovered,
    view: need(webViewIn(screen), "the fullscreen WebView"),
    find: ({ maybeSubWorkflow }) => maybeSubWorkflow,
    name: "the sub-workflow's step",
  });
  await press(need(reached.maybeSubWorkflow, "a sub-workflow in fullscreen"));
  const backToParent = "‹ Back to commentAnswering";
  await requireDiagram({ ready: (frame) => frame.fullscreen && frame.steps.includes("judge"), failure: "The sub-workflow did not open in fullscreen" });
  await awaitScreen({ name: appearance + "-over-sub-workflow", ready: (xml) => shows(xml, backToParent), failure: "No way back from the sub-workflow" });
  await back();
  await Bun.sleep(1000);
  await requireDiagram({ ready: (frame) => frame.fullscreen && frame.steps.includes("judge"), failure: "Back left the fullscreen sub-workflow" });
  await tap(backToParent);
  const returned = await requireDiagram({
    ready: (frame) => frame.fullscreen && frame.steps.includes("decide") && Option.isSome(frame.maybeExitFullscreen),
    failure: "Returning to the workflow left fullscreen",
  });
  await targetIn(await shot("back-from-sub-workflow"), returned).press(need(returned.maybeExitFullscreen, "Exit fullscreen control"));
  await requireDiagram({
    ready: (frame) => !frame.fullscreen && Option.isSome(frame.maybeExpand) && frame.steps.includes("decide"),
    failure: "Exit fullscreen did not return to the page",
  });
  if (!isWorkflowPage(await shot("exited"))) throw new Error("Exit fullscreen did not return to the workflow's page");
}

/** What the comments may take of the screen's height at most. */
const MOST_OF_SCREEN = 0.7;

/**
 * Taps the agent step on the page, outside fullscreen. Its comments must be on the screen at once, all of them and at its
 * bottom, with the page behind them where it was. That holds while typing, after Back, and after Close with the keyboard up.
 */
async function checkPageComments(appearance: Appearance) {
  const name = appearance + "-page";
  const screen = await systemBounds(appearance);
  const view = need(webViewIn(await tree()), "the workflow on the page");
  const initial = await requireDiagram({
    ready: (frame) => !frame.fullscreen && frame.hasRuntime && Option.isSome(frame.maybeAgentStep),
    failure: "No step to tap on the page",
  });
  const reached = await panTo({ initial, view, find: ({ maybeAgentStep }) => maybeAgentStep, name: "the agent step on the page" });
  const openComments = async (shot: string) => {
    await touchTarget({ view, width: reached.width }).press(need(reached.maybeAgentStep, "the agent step on the page"));
    return await awaitComments(true, shot);
  };
  const requirePage = async (xml: string, after: string) => {
    if (!isWorkflowPage(xml) || !isScrolledAs(xml, view)) throw new Error("The page was not where it had been after " + after);
    await requireDiagram({
      ready: (frame) => !frame.fullscreen && frame.hasRuntime && frame.scale === reached.scale && isPlacedAs(frame, reached),
      failure: "The workflow was not where it had been after " + after,
    });
  };

  const comments = await openComments(name + "-comments");
  const sheet = need(nodeBounds(comments, /<node [^>]*content-desc="Comments on [^>]*>/), "the comments on the page");
  const unseen = [...INSPECTED_TEXTS.comments, "New comment", "Send"].filter((text) => !shows(comments, text));
  await keep(name + "-comments.json", { screen, sheet, view, unseen });
  const isTooTall = sheet.bottom - sheet.top > (screen.bottom - screen.top) * MOST_OF_SCREEN + 1;
  if (unseen.length > 0 || isTooTall || Math.abs(sheet.bottom - screen.bottom) > 1) {
    throw new Error("The comments are not a sheet at the bottom of the screen: " + JSON.stringify({ screen, sheet, unseen }));
  }
  if (!isScrolledAs(comments, view)) throw new Error("Opening the comments scrolled the page");
  const closed = await typeAndGoBack({
    comments,
    name,
    whileTyping: async (xml) => {
      // The comments can cover all of the workflow while the keyboard is up.
      if (Option.exists(webViewIn(xml), ({ top }) => top !== view.top)) throw new Error("Typing a comment scrolled the page");
    },
  });
  await requirePage(closed, "Back");

  await openCommentBox(await openComments(name + "-comments-again"));
  await tap("Close comments");
  await awaitComments(false, name + "-comments-closed-typing");
  await awaitKeyboard(false);
  await requirePage(await capture(name + "-after-typing"), "Close with the keyboard up");
}

/** Whether the page shows all of an element with this text. A WebView can give a list's row as one element, with its texts joined. */
const showsWhole = (xml: string, text: string) =>
  Option.exists(nodeBounds(xml, /<node [^>]*class="android\.widget\.ScrollView"[^>]*>/), (page) =>
    Array.from(xml.matchAll(/<node [^>]*>/g), ([node]) => node).some(
      (node) => node.includes(text) && Option.exists(boundsOf(node), ({ top, bottom }) => top > page.top && bottom < page.bottom),
    ),
  );

/**
 * Taps the agent step in fullscreen, which opens its comments and selects it. Then scrolls the page to the panel under the
 * workflow, which must show the step's task, figures, finished run and transcript.
 */
async function checkStepPanel(appearance: Appearance) {
  const embedded = await requireDiagram({
    ready: (frame) => !frame.fullscreen && frame.hasRuntime && Option.isSome(frame.maybeExpand),
    failure: "No workflow whose step can be opened",
  });
  const page = await tree();
  await targetIn(page, embedded).press(need(embedded.maybeExpand, "Expand workflow control"));
  const expanded = { ready: (frame: DrawnDiagram) => frame.fullscreen && frame.width > embedded.width, failure: "The workflow did not fill the screen" };
  await requireDiagram(expanded);
  // Android can still be resizing the first wide frame, so the diagram is read again after the screen.
  const view = need(webViewIn(await tree()), "the fullscreen WebView");
  const reached = await panTo({ initial: await requireDiagram(expanded), view, find: ({ maybeAgentStep }) => maybeAgentStep, name: "the agent step" });
  const { press } = touchTarget({ view, width: reached.width });
  await press(need(reached.maybeAgentStep, "the agent step"));
  const comments = await awaitComments(true, appearance + "-step-comments");
  const unsaid = INSPECTED_TEXTS.comments.filter((text) => !shows(comments, text));
  if (unsaid.length > 0) throw new Error("The step's comments don't show " + unsaid.join(", "));
  await back();
  await awaitComments(false, appearance + "-step-comments-closed");
  await press(need((await requireDiagram(expanded)).maybeExitFullscreen, "Exit fullscreen control"));
  await requireDiagram({ ready: (frame) => !frame.fullscreen && Option.isSome(frame.maybeExpand), failure: "The step's workflow did not return to the page" });

  // One swipe moves less than the page shows, so no text can be passed unseen.
  const beside = String(Math.round(need(webViewIn(page), "the workflow on the page").left / 2));
  let missing: ReadonlyArray<string> = INSPECTED_TEXTS.panel;
  let pictures = 0;
  for (let swipe = 0; swipe < 12 && missing.length > 0; swipe++) {
    await shell("input", "swipe", beside, "1500", beside, "800", "600");
    await Bun.sleep(600);
    const seen = await tree();
    if (!missing.some((text) => showsWhole(seen, text))) continue;
    const shown = await capture(appearance + "-step-panel-" + ++pictures);
    missing = missing.filter((text) => !showsWhole(shown, text));
  }
  if (missing.length > 0) throw new Error("The step's panel never showed " + missing.join(", "));
}

/** Opens another app over Jive. The emulator's launcher can stop responding and cover the screen with its own error. */
const leaveJive = async () => {
  await shell("am", "start", "-W", "-a", "android.settings.SETTINGS");
  await Bun.sleep(2000);
};

/** Ends the app as Android does with one in the background. */
const endInBackground = async () => {
  const killBy = Date.now() + 30000;
  while (Option.isSome(await getProcessId()) && Date.now() < killBy) {
    await shell("am", "kill", app);
    await Bun.sleep(500);
  }
  if (Option.isSome(await getProcessId())) throw new Error("Android did not end Jive in the background");
};

/** Stops the app's process where it is, as Android does with one that stays in the background. Opening the app lets it go on. */
const freezeInBackground = async () => {
  const isFrozen = async () => (await shell("dumpsys", "activity", "settings")).split("\n").some((line) => line.trimEnd().endsWith(" " + app));
  const freezeBy = Date.now() + 30000;
  while (!(await isFrozen()) && Date.now() < freezeBy) {
    await shell("am", "freeze", app);
    await Bun.sleep(500);
  }
  if (!(await isFrozen())) throw new Error("Android did not freeze Jive in the background");
};

/** Android's current wall-clock time in milliseconds, rounded up to the next second so advancing by an absence never falls short. */
const getClock = async () => {
  const raw = (await shell("date", "+%s")).trim();
  if (!/^\d+$/.test(raw)) throw new Error("Could not read Android's clock: " + raw);
  return (Number(raw) + 1) * 1000;
};

/** Sets Android's clock, which takes no root: its shell holds `SET_TIME`. */
const setClock = (time: number) => shell("cmd", "alarm", "set-time", String(time));

/** Leaves Jive and reopens it: from the background, after Android ended its process, and with an update after a short and a long absence. */
async function checkReopen(appearance: Appearance) {
  const results: object[] = [];
  const record = async (reopen: string, pidBefore: string, startedAt: number) => {
    const result = { reopen, sameProcess: Option.contains(await getProcessId(), pidBefore), kept: await readMarks(), drawnWithinMs: Date.now() - startedAt };
    results.push(result);
    log("Reopened", JSON.stringify(result));
    await keep(appearance + "-reopen.json", results);
    return result;
  };
  const requireProcessId = async () => need(await getProcessId(), "the app's process before leaving Jive");

  // Start from the top of the page, then leave it slightly scrolled with the diagram's toolbar still visible.
  const beside = String(Math.round(need(webViewIn(await tree()), "a workflow to reopen").left / 2));
  for (let swipe = 0; swipe < 2; swipe++) await shell("input", "swipe", beside, "700", beside, "1500", "300");
  await shell("input", "swipe", beside, "1100", beside, "1010", "750");
  const view = need(webViewIn(await tree()), "the workflow before leaving Jive");
  const start = await requireDiagram({ ready: (frame) => frame.hasRuntime && !frame.fullscreen, failure: "No diagram to reopen" });
  const inputWire = need(start.maybeInputWire, "a line before leaving Jive");
  const zoomIn = need(start.maybeZoomIn, "Zoom in before leaving Jive");
  const expand = need(start.maybeExpand, "Expand workflow before leaving Jive");
  const { press, pixels } = touchTarget({ view, width: start.width });
  const screen = await systemBounds(appearance);
  await press(inputWire);
  await requireDiagram({ ready: (frame) => frame.inputTraced, failure: "Could not select a line before leaving Jive" });
  await press(zoomIn);
  const zoomed = await requireDiagram({ ready: (frame) => frame.scale > start.scale && frame.inputTraced, failure: "Could not zoom in before leaving Jive" });

  for (const place of ["page", "fullscreen"] as const) {
    if (place === "fullscreen") await press(expand);
    // The fullscreen flag can change before Android has resized the WebView.
    const ready = (frame: DrawnDiagram) =>
      frame.scale === zoomed.scale &&
      frame.inputTraced &&
      frame.hasRuntime &&
      (place === "page"
        ? !frame.fullscreen
        : frame.fullscreen &&
          Math.abs(frame.width * pixels - (screen.right - screen.left)) <= pixels &&
          Math.abs(frame.height * pixels - (screen.bottom - screen.top)) <= pixels);
    await requireDiagram({
      ready,
      failure: "The " + place + " was not ready to leave",
    });
    const bounds = need(webViewIn(await capture(appearance + "-leaving-" + place)), "the " + place + " before leaving Jive");
    const before = await requireDiagram({ ready, failure: "The " + place + " changed before leaving Jive" });
    await keep(appearance + "-leaving-" + place + ".json", written(before));
    const pid = await requireProcessId();
    await markDiagram();
    await leaveJive();
    const check = fixture.holdSessionCheck();
    const startedAt = Date.now();
    await launch();
    const asked = await within(check.asked, 30000);
    const maybeDuring = webViewIn(await capture(appearance + "-checking-" + place));
    check.answer();
    if (!asked) throw new Error("Returning to Jive did not check the session");
    if (!Option.exists(maybeDuring, (during) => isSame(during, bounds))) {
      throw new Error("The " + place + " left the screen while the session was checked: " + JSON.stringify({ bounds, during: Option.toArray(maybeDuring) }));
    }
    const after = await requireDiagram({
      ready: (frame) =>
        frame.hasRuntime && frame.fullscreen === before.fullscreen && frame.inputTraced && frame.scale === before.scale && isPlacedAs(frame, before),
      failure: "Returning to the " + place + " lost its zoom, position or selected line",
    });
    const result = await record("background, " + place, pid, startedAt);
    if (!result.sameProcess || !result.kept.document || !result.kept.drawing) {
      throw new Error("Returning to the " + place + " drew the workflow again: " + JSON.stringify({ result, after: written(after) }));
    }
    if (!Option.exists(webViewIn(await capture(appearance + "-returned-" + place)), (returned) => isSame(returned, bounds))) {
      throw new Error("Returning to the " + place + " moved the page");
    }
  }

  const reopensHere = async (reopen: string) => {
    if (!isWorkflowPage(await capture(appearance + "-reopened-" + reopen))) throw new Error("Jive did not reopen on the workflow after " + reopen);
  };
  // Android can end a background app at any time to free memory. Its page is restored, but everything loads again.
  const alive = await requireProcessId();
  await markDiagram();
  await leaveJive();
  await endInBackground();
  let startedAt = Date.now();
  await launch();
  await requireDiagram({ ready: drawsInFrame, failure: "The workflow did not reopen after Android ended Jive" });
  await record("process ended", alive, startedAt);
  await reopensHere("process-ended");

  // An update is downloaded on the next return. It doesn't restart Jive there, nor after another short absence.
  const updated = await requireProcessId();
  await markDiagram();
  await leaveJive();
  fixture.offerUpdate();
  await launch();
  await awaitDownloadedOta();
  await leaveJive();
  startedAt = Date.now();
  await launch();
  await Bun.sleep(5000);
  const waited = await record("update downloaded", updated, startedAt);
  if (!waited.sameProcess || !waited.kept.document || !waited.kept.drawing) {
    throw new Error("A downloaded update restarted Jive in front of the person using it: " + JSON.stringify(waited));
  }

  // Jive measures an absence by Android's clock, so the clock moves on and nothing waits.
  await leaveJive();
  const autoTime = (await shell("settings", "get", "global", "auto_time")).trim();
  let failed = true;
  try {
    // Keep network or emulator time sync from snapping the clock back before Jive returns.
    await shell("settings", "put", "global", "auto_time", "0");
    await setClock((await getClock()) + LONG_ABSENCE_MS);
    // The rest of a long absence: Android freezes Jive within minutes, and its connections end meanwhile.
    await freezeInBackground();
    fixture.dropConnections();
    startedAt = Date.now();
    await launch();
    await awaitOta();
    await requireDiagram({ ready: drawsInFrame, failure: "The workflow did not reopen after an update" });
    const restarted = await record("update", updated, startedAt);
    if (!restarted.sameProcess) throw new Error("Android ended Jive during the long absence, so a fresh start ran the update and no restart was tested");
    await reopensHere("update");
    failed = false;
  } finally {
    const restore = async () => {
      await setClock(Date.now());
      if (autoTime === "0" || autoTime === "1") await shell("settings", "put", "global", "auto_time", autoTime);
      else await shell("settings", "delete", "global", "auto_time");
    };
    if (failed) await restore().catch((error: unknown) => logError("Could not restore Android's clock:", error));
    else await restore();
  }
}

const spinning = (xml: string) => /class="android\.widget\.ProgressBar"/.test(xml);
const within = (wait: Promise<unknown>, milliseconds: number) => Promise.race([wait.then(() => true), Bun.sleep(milliseconds).then(() => false)]);
/** The workflow as its graph draws it, with or without the server's live counts. */
const drawn = (frame: DrawnDiagram) => frame.visibleShapes > 2 && frame.entryVisible;

const PROBE = "JIVE_STORAGE_PROBE ";
/** What `storageProbe.ts` wrote to Android's log at a launch. */
const readProbe = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      synchronous: Schema.Struct({
        answered: Schema.Boolean,
        maybeValue: Schema.OptionFromOptionalKey(Schema.Struct({ fromLastLaunch: Schema.String, listed: Schema.Boolean })),
      }).pipe(Schema.encodeKeys({ maybeValue: "value" })),
      asynchronous: Schema.Struct({ answered: Schema.Boolean }),
    }),
  ),
);

/**
 * Keeps the open workflow through a lost connection, through an extended offline period, and
 * through Android ending the app. Runs all three before failing, so one run says which of them hold.
 */
async function checkKept(appearance: Appearance) {
  const results: Array<{ readonly check: string; readonly ok: boolean }> = [];
  const record = async (check: string, facts: object, ok: boolean) => {
    const result = { check, ok, ...facts };
    results.push(result);
    log("Kept", JSON.stringify(result));
    await keep(appearance + "-kept.json", results);
  };
  const open = async (name: string) => {
    await shell("am", "force-stop", app);
    await launch();
    await requireDiagram({ ready: drawsInFrame, failure: "The workflow did not open before " + name });
    await markDiagram();
    return need(webViewIn(await capture(appearance + "-kept-before-" + name)), "the workflow before " + name);
  };
  /** The marks still there. A page that can't be read has kept neither, and says why. */
  const keptMarks = () => readMarks().catch((error: unknown) => ({ document: false, drawing: false, problem: String(error) }));
  const read = async (name: string, bounds: Bounds) => {
    const xml = await capture(appearance + "-kept-" + name);
    return { ...(await keptMarks()), inPlace: Option.exists(webViewIn(xml), (view) => isSame(view, bounds)), spinner: spinning(xml) };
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

  const beforeOffline = await open("offline");
  await device.removeReverse("tcp:8765");
  fixture.dropConnections();
  await Bun.sleep(20000);
  const offline = await read("offline", beforeOffline);
  await leaveJive();
  await Bun.sleep(15000);
  const reads = fixture.memberReads();
  await device.reverse("tcp:8765", "tcp:8765");
  await launch();
  const recoverBy = Date.now() + 40000;
  while (fixture.memberReads() === reads && Date.now() < recoverBy) await Bun.sleep(300);
  const recovered = fixture.memberReads() > reads;
  await Bun.sleep(3000);
  const online = await read("online", beforeOffline);
  await record("offline and back online", { recovered, offline, online }, recovered && untouched(offline) && untouched(online));

  await open("process-ended");
  await leaveJive();
  await endInBackground();
  const silence = fixture.holdAnswers({ http: true });
  const startedAt = Date.now();
  await launch();
  const shownWithoutServers = Option.isSome((await waitForDiagram(drawn)).maybeReady);
  const drawnWithinMs = Date.now() - startedAt;
  const launched = await capture(appearance + "-kept-launched");
  if (shownWithoutServers) await markDiagram();
  silence.release();
  const live = Option.isSome((await waitForDiagram(drawsInFrame)).maybeReady);
  const marks = await keptMarks();
  await capture(appearance + "-kept-live");
  // The last launch's line.
  const maybeStorage = pipe(
    Arr.last(Array.from((await text("logcat", "-d")).matchAll(/JIVE_STORAGE_PROBE \{.*\}/g), ([line]) => line)),
    Option.map((line) => readProbe(line.slice(PROBE.length))),
  );
  const answersAtOnce = Option.exists(
    maybeStorage,
    ({ synchronous, asynchronous }) =>
      !asynchronous.answered && Option.exists(synchronous.maybeValue, ({ fromLastLaunch, listed }) => fromLastLaunch === "saved" && listed),
  );
  await record(
    "process ended",
    { storage: Option.toArray(maybeStorage), shownWithoutServers, drawnWithinMs, spinner: spinning(launched), live, marks },
    shownWithoutServers && marks.document && live && answersAtOnce,
  );

  const failed = results.filter(({ ok }) => !ok).map(({ check }) => check);
  if (failed.length > 0) throw new Error("The open workflow was not kept: " + failed.join(", ") + ". " + JSON.stringify(results));
}

/** How far a row's text stays from its edges, in the screen's own pixels. Every row's padding is more. */
const ROW_MARGIN = 8;

/**
 * Captures the Connectors list with two namesake accounts disambiguated by canonical ID and checks that each row holds
 * its text. Then opens the setup-incomplete account (whose breadcrumb shows its canonical ID), checks that every
 * permission row holds its text, and verifies the step so setup completes. Ends by removing the account's row under a
 * held finger, and checks that the next tap works.
 */
async function checkConnectorAccount(appearance: Appearance) {
  const shot = (name: string) => capture(appearance + "-account-" + name);
  /** Moves the page by a part of the screen's height, a positive one toward its end. */
  const scrollBy = async (pixels: number) => {
    await shell("input", "swipe", "448", String(1200 + pixels / 2), "448", String(1200 - pixels / 2), "600");
    await Bun.sleep(600);
  };
  const awaitPage = async ({
    ready,
    step,
    name,
  }: {
    readonly ready: (xml: string) => boolean;
    readonly step: () => Promise<unknown>;
    readonly name: string;
  }) => {
    const deadline = Date.now() + 40000;
    while (Date.now() < deadline) {
      const xml = await tree();
      if (ready(xml)) return xml;
      await step();
    }
    await shot("missing");
    throw new Error("The account's page never showed " + name);
  };
  const wait = () => Bun.sleep(400);
  const requireRows = async ({ xml, names, file }: { readonly xml: string; readonly names: ReadonlyArray<string>; readonly file: string }) => {
    const rows = shownRows(xml, names);
    await keep(file, rows);
    const missing = names.filter((name) => !rows.some((row) => row.name === name)).map((name) => name + " isn't there");
    const problems = [...missing, ...rowTextProblems({ rows, margin: ROW_MARGIN })];
    if (problems.length > 0) throw new Error("Rows don't hold their text in " + appearance + ": " + problems.join("; "));
    return rows;
  };

  fixture.configure(appearance);
  fixture.answer("connectors:groups", setupAccountGroups("jive-sh"));
  fixture.answer("connectors:request", { warning: "Read and update repositories." });
  fixture.answer("connectors:completeSetupStep", { status: "completed" });
  fixture.answer("packageIndex:list", []);
  await shell("am", "force-stop", app);
  await launch();
  await tap("Connectors");
  await awaitPage({ ready: (xml) => shows(xml, SETUP_ACCOUNT_ROW) && shows(xml, SECOND_ACCOUNT_ROW), step: wait, name: "the Connectors list" });
  const connectorsList = await capture(appearance + "-connectors-list");
  const connectorRows = await requireRows({
    xml: connectorsList,
    names: [SETUP_ACCOUNT_ROW, SECOND_ACCOUNT_ROW],
    file: `${appearance}-connectors-list-rows.json`,
  });
  for (const expected of [
    { row: SETUP_ACCOUNT_ROW, id: SETUP_ACCOUNT_ID, status: "Setup incomplete ›" },
    { row: SECOND_ACCOUNT_ROW, id: SECOND_ACCOUNT_ID, status: "Connected ›" },
  ]) {
    const texts = need(
      Arr.findFirst(connectorRows, ({ name }) => name === expected.row),
      expected.row,
    ).texts.map(({ text }) => text);
    const missingText = [SETUP_ACCOUNT, `· ${CONNECTION_TYPE}`, `· ${expected.id}`, expected.status].filter((label) => !texts.includes(label));
    if (missingText.length > 0) {
      throw new Error(`Connectors list row "${expected.row}" in ${appearance} missed ${missingText.join(", ")}: ${JSON.stringify(texts)}`);
    }
  }
  await tap(SETUP_ACCOUNT_ROW);

  await awaitPage({ ready: (xml) => shows(xml, "⚠ Setup incomplete (4 of 5)") && shows(xml, "Finish setup"), step: wait, name: "Setup incomplete view" });
  const unfinished = await shot("setup-unfinished");
  if (
    !shows(unfinished, "Back to GitHub") ||
    !shows(unfinished, SETUP_ACCOUNT_ID) ||
    shows(unfinished, "Back to Connectors") ||
    shows(unfinished, "‹ Connectors")
  ) {
    throw new Error("Account breadcrumb should show ‹ GitHub / " + SETUP_ACCOUNT_ID + " without ‹ Connectors");
  }

  await tap("Finish setup");
  const editXml = await awaitPage({ ready: (xml) => shows(xml, "Step 5 of 5"), step: wait, name: "Finish setup flat stepper" });
  if (
    !shows(editXml, "Back to GitHub") ||
    !shows(editXml, "Back to " + SETUP_ACCOUNT_ID) ||
    !shows(editXml, "Edit") ||
    shows(editXml, "Back to Connectors") ||
    shows(editXml, "‹ Connectors")
  ) {
    throw new Error("Finish setup breadcrumb should show ‹ GitHub / " + SETUP_ACCOUNT_ID + " / Edit without ‹ Connectors");
  }
  await tap("Edit Permissions");
  await scrollBy(-900);

  // Rich permission cards stack monospace permissions + Needed by bullets, so scroll each card fully into view and check its margins.
  const showsWholeRow = (xml: string, rowName: string) => {
    const rows = shownRows(xml, [rowName]);
    return (
      rows.length === 1 &&
      Option.exists(nodeBounds(xml, /<node [^>]*class="android\.widget\.ScrollView"[^>]*>/), (page) =>
        rows.every(({ bounds }) => bounds.top > page.top && bounds.bottom < page.bottom),
      )
    );
  };
  for (const rowName of PERMISSION_ROWS) {
    await awaitPage({ ready: (xml) => showsWholeRow(xml, rowName), step: () => scrollBy(300), name: `the whole ${rowName} permission row` });
    await requireRows({
      xml: await shot(`permissions-${rowName.toLowerCase().replaceAll(" ", "-")}`),
      names: [rowName],
      file: `${appearance}-account-${rowName.toLowerCase().replaceAll(" ", "-")}-rows.json`,
    });
  }

  await awaitPage({ ready: (xml) => shows(xml, "Cancel"), step: () => scrollBy(300), name: "Cancel" });
  await tap("Cancel");
  await awaitPage({ ready: (xml) => shows(xml, "Finish setup"), step: () => scrollBy(-300), name: "Finish setup" });
  await tap("Finish setup");
  await awaitPage({ ready: (xml) => shows(xml, VERIFY_SSH_KEYS), step: () => scrollBy(300), name: VERIFY_SSH_KEYS });
  await tap(VERIFY_SSH_KEYS);
  await awaitPage({ ready: (xml) => shows(xml, "Edit") && !shows(xml, "Finish setup"), step: () => scrollBy(-300), name: "completed account view" });
  await scrollBy(-900);
  const complete = await shot("setup-complete");
  if (shows(complete, "Add SSH keys") || shows(complete, "⚠ Setup incomplete")) throw new Error("Finishing the last step didn't return to the completed view");
  if (!shows(complete, "Back to GitHub") || !shows(complete, SETUP_ACCOUNT_ID) || shows(complete, "Back to Connectors") || shows(complete, "‹ Connectors")) {
    throw new Error("Completed account breadcrumb should show ‹ GitHub / " + SETUP_ACCOUNT_ID + " without ‹ Connectors");
  }
  // The next launch reopens the page this one ends on, and the check starts from the list.
  await tap("Back to GitHub");
  await tap("Back to Connectors");
  const list = await awaitPage({ ready: (xml) => shows(xml, SETUP_ACCOUNT_ROW), step: wait, name: "the list of connectors again" });

  // React Native 0.88.0 ignores the tap after a touch whose view was removed under the finger (`patches/`). The account
  // goes from the server's answer while its row is held, and the one tap after that must open the list of organizations.
  const { x, y } = need(centerOf(list, SETUP_ACCOUNT_ROW), "the account's row");
  await shell("input", "motionevent", "DOWN", String(x), String(y));
  fixture.answer("connectors:groups", { canConnect: false, categories: [] });
  fixture.dropConnections();
  await Bun.sleep(4000);
  const held = await shot("row-removed");
  await shell("input", "motionevent", "UP", String(x), String(y));
  if (shows(held, SETUP_ACCOUNT_ROW)) throw new Error("The account's row stayed under the finger, so no touch ended on a removed view");
  await tap("jive-sh");
  await awaitPage({ ready: (xml) => shows(xml, "+ New"), step: wait, name: "the organizations after one tap" });
  await shell("am", "force-stop", app);
}

try {
  await shell("wm", "size", "824x1830");
  await shell("wm", "density", "320");
  log(await shell("wm", "size"), await shell("wm", "density"), "(412 × 915 dp)");
  await device.reverse("tcp:8765", "tcp:8765");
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
    } else await checkPageComments(appearance);
    await checkStepPanel(appearance);
    await shell("am", "force-stop", app);
  }
  for (const appearance of ["light", "dark"] as const) await checkConnectorAccount(appearance);
} catch (error) {
  await capture("failure").catch(() => {});
  await device.writeDiagnostics("run-failure");
  logError(error);
  process.exitCode = 1;
} finally {
  await device.saveLogcat(evidence + "logcat.txt");
  fixture.server.stop(true).catch((error: unknown) => logError("The fixture's server didn't stop:", error));
}

async function checkDiagram(appearance: Appearance) {
  const shot = (name: string) => capture(appearance + "-" + name);
  await launch();
  if (appearance === "dark") {
    // The first launch runs the code in the APK and downloads the update, which the next fresh start runs.
    await awaitDownloadedOta();
    await shell("am", "force-stop", app);
    await launch();
  }
  log("Android app PID", (await shell("pidof", app)).trim());
  await awaitOta();
  if (appearance === "dark") {
    await tap("Organizations");
    await tap("Workflows");
    await tap("Open commentAnswering");
  }
  const { maybeReady, maybeLatest } = await waitForDiagram((frame) => drawsInFrame(frame) && frame.light === (appearance === "light"));
  const graphReads = fixture.graphReads();
  const activityReads = fixture.activityReads();
  const latest = Option.toArray(Option.map(maybeLatest, written));
  await keep(appearance + "-diagram.json", { updateId: fixture.updateId(), graphReads, activityReads, diagram: latest });
  log("Native workflow diagram", JSON.stringify({ graphReads, activityReads, diagram: latest }));
  const xml = await shot("comment-answering");
  if (appearance === "light" && (!isWorkflowPage(xml) || graphReads < 1)) {
    throw new Error("After force-stop, Jive did not reopen jive-sh › Workflows › commentAnswering without taps");
  }
  // Use the outer WebView's visible bounds, available even before the accessibility tree includes its controls.
  const maybeShown = Option.filter(
    Option.all([maybeReady, webViewIn(xml)]),
    ([{ width, canvas }, view]) =>
      graphReads >= 1 && activityReads >= 1 && (view.bottom - view.top) / ((view.right - view.left) / width) - canvas.top >= visibleCanvasHeight,
  );
  if (Option.isNone(maybeShown)) {
    for (let step = 0; step < 5; step++) await shell("input", "swipe", "410", "1500", "410", "650", "350");
    await shot("comment-answering-figures");
    throw new Error("The registered commentAnswering diagram is absent from the top of the Android screen");
  }
  const [diagram, shownAt] = maybeShown.value;
  const zoomIn = need(diagram.maybeZoomIn, "Zoom in control");

  /** Enters fullscreen from a partially scrolled page with the toolbar still visible. */
  const scrollPage = async (): Promise<Bounds> => {
    await shell("input", "swipe", String(shownAt.left / 2), "1100", String(shownAt.left / 2), "1010", "750");
    const moved = need(webViewIn(await shot("before-expand")), "the workflow after scrolling the page");
    if (moved.top >= shownAt.top) throw new Error("Could not scroll the page before expanding");
    return moved;
  };
  const webView = appearance === "light" ? await scrollPage() : shownAt;

  if (!diagram.hasOutcomes || !diagram.grouped) {
    throw new Error("Unexpected " + appearance + " task outlets or account details: " + JSON.stringify(written(diagram)));
  }

  // Drive the native touch path. A DOM event alone would bypass the surrounding Android ScrollView.
  const { pixels, screenY, press } = touchTarget({ view: webView, width: diagram.width });
  const visibleBottom = (webView.bottom - webView.top) / pixels;
  const key = need(diagram.maybeKey, "Key control");
  await press(key);
  const withKey = await requireDiagram({
    ready: (frame) => frame.keyOpen && Option.exists(frame.maybeKeyBottom, (bottom) => bottom <= visibleBottom + 1),
    failure: "The open key did not fit the visible WebView",
  });
  if (withKey.canvas.top !== diagram.canvas.top || !startsLevelWith(withKey, diagram)) throw new Error("Opening the embedded key moved the workflow");
  await shot("key-overlay");
  await press(key);
  await requireDiagram({ ready: (frame) => !frame.keyOpen, failure: "The embedded key did not close" });
  if (diagram.inputTraced) throw new Error("Expected an unselected task input path");
  await press(need(diagram.maybeInputWire, "the task input path"));
  const traced = await requireDiagram({
    ready: (frame) => frame.inputTraced,
    failure: "The task input path did not stay highlighted after a tap",
  });
  await shot("selected-path");
  let current = await checkFullscreen({ appearance, xml, webView, traced });
  for (const mode of ["Finished", "In progress"]) {
    await press(need(current.maybeOtherMode, "switch to " + mode));
    const ready = (frame: DrawnDiagram) =>
      frame.mode === mode && frame.hasRuntime && frame.entryVisible && !frame.nativeScroll && Math.abs(frame.height - frame.bodyHeight) <= 1;
    current = await requireDiagram({ ready, failure: "Switch to " + mode + " failed" });
    if (!current.inputTraced) throw new Error("Switch to " + mode + " cleared the selected path");
    if (!isScrolledAs(await shot(mode === "Finished" ? "finished" : "in-progress"), webView)) throw new Error("Switching to " + mode + " scrolled the page");
    if (mode === "Finished") {
      if (current.statistic !== "p90") throw new Error("The initial statistic was not p90");
      await press(need(current.maybeAverage, "Average control"));
      current = await requireDiagram({ ready: (frame) => ready(frame) && frame.statistic === "Average", failure: "Average did not update the task and queue" });
      await shot("average");
    }
  }
  if (!drawsInFrame(current) || current.canvas.top !== diagram.canvas.top) throw new Error("In progress did not restore the initial view");
  const x = String(Math.round((webView.left + webView.right) / 2));
  const upper = screenY(diagram.canvas.top + 20);
  const lower = screenY(diagram.canvas.top + 100);
  const swipe = async ({ before, down }: { readonly before: DrawnDiagram; readonly down: boolean }) => {
    await shell("input", "swipe", x, down ? upper : lower, x, down ? lower : upper, "350");
    return await requireDiagram({
      ready: (frame) => !frame.nativeScroll && !frame.dragging && movedDown(before, frame) * (down ? 1 : -1) > 20,
      failure: "The graph did not follow the swipe from " + JSON.stringify(Option.toArray(before.maybeEntry)),
    });
  };
  // Pull the graph below its starting position, then swipe on the newly exposed background.
  const panned = await swipe({ before: current, down: true });
  if (!panned.inputTraced) throw new Error("Panning cleared the selected path");
  await clearPathByTappingEmptyCanvas({
    before: panned,
    isCleared: (frame) => frame.hasRuntime && !frame.inputTraced,
    press: () => press({ x: diagram.width / 2, y: diagram.canvas.top + 20 }),
    failure: "Tapping empty canvas did not clear the path",
  });
  if (!isScrolledAs(await shot("panned"), webView)) throw new Error("Swiping inside the diagram moved the Android page");
  const fromBlank = await swipe({ before: panned, down: true });
  const reversed = await swipe({ before: fromBlank, down: false });
  if (!isScrolledAs(await shot("reversed"), webView)) throw new Error("Panning on empty canvas moved the Android page");
  await press(zoomIn);
  const zoomed = await requireDiagram({ ready: (frame) => frame.scale > diagram.scale, failure: "Tapping Zoom in did not enlarge the workflow" });
  await keep(appearance + "-gestures.json", { panned: written(panned), fromBlank: written(fromBlank), reversed: written(reversed), zoomed: written(zoomed) });
  if (!isScrolledAs(await shot("zoomed"), webView)) throw new Error("Tapping Zoom in moved the Android page");

  await press(need(zoomed.maybeNextStart, "Next start control"));
  const centered = await requireDiagram({
    ready: (frame) => symbolCentered({ frame, visibleBottom, scale: zoomed.scale, maybeCenter: frame.maybeStartCenter }),
    failure: "Next start did not center the start at the current zoom",
  });
  await keep(appearance + "-start-centered.json", { visibleBottom, centered: written(centered) });
  if (!isScrolledAs(await shot("start-centered"), webView)) throw new Error("Next start scrolled the page");
  await press(need(centered.maybeResetZoom, "Reset zoom control"));
  const reset = await requireDiagram({
    ready: (frame) => drawsInFrame(frame) && frame.scale === diagram.scale && isPlacedAs(frame, diagram),
    failure: "Reset zoom did not restore the initial diagram",
  });
  if (!isScrolledAs(await shot("reset"), webView)) throw new Error("Reset zoom scrolled the page");

  const beside = String(Math.round(webView.left / 2));
  await shell("input", "swipe", beside, lower, beside, upper, "350");
  const afterSwipe = need(webViewIn(await shot("page-scrolled")), "the workflow after scrolling the page");
  const scrolled = await inspectDiagram();
  log("Android gestures", { zoom: zoomed.scale, webView, afterSwipe });
  if (afterSwipe.top >= webView.top) throw new Error("Swiping beside the diagram did not scroll the Android page");
  if (scrolled.kind === "blank") throw new Error("A page swipe left no diagram");
  const entry = need(scrolled.maybeEntry, "the first step after a page swipe");
  const entryBefore = need(reset.maybeEntry, "the first step before a page swipe");
  if (entry.x !== entryBefore.x || entry.y !== entryBefore.y || scrolled.scale !== reset.scale || scrolled.nativeScroll)
    throw new Error("A page swipe changed the diagram");
  if (appearance === "light") {
    // A swipe can still be moving when its first frame is visible over the debugging connection.
    let last = await panTo({ initial: scrolled, view: afterSwipe, find: ({ maybeActiveChip }) => maybeActiveChip, name: "the answer step's models" });
    const view = need(webViewIn(await shot("before-model-tap")), "the diagram after panning to the model");
    const positioned = await requireDiagram({
      ready: (frame) => {
        const still = isPlacedAs(frame, last);
        last = frame;
        return still && frame.grouped && !frame.groupOpen && !frame.nativeScroll && frame.scale === scrolled.scale;
      },
      failure: "The model stack did not settle after the swipe",
    });
    await keep(appearance + "-before-model-tap.json", written(positioned));
    const active = need(positioned.maybeActiveChip, "the active subscription");
    const target = touchTarget({ view, width: positioned.width });
    const bottom = (view.bottom - view.top) / target.pixels;
    await target.press(active);
    await requireDiagram({
      ready: (frame) =>
        frame.groupOpen &&
        frame.grouped &&
        frame.scale === positioned.scale &&
        isPlacedAs(frame, positioned) &&
        Option.exists(
          frame.maybeTooltip,
          (panel) => panel.left >= 0 && panel.right <= frame.width && panel.top >= frame.canvas.top && panel.bottom <= bottom + 1,
        ),
      failure: "Tapping the active subscription did not open its limits at the same pan and zoom",
    });
    await shot("active-model");
    await checkOverDiagram(appearance);
  }
}
