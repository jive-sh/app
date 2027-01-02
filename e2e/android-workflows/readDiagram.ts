import "../support/inPage";
import { Array as Arr, Option, pipe, Schema } from "effect";
import { Frame, type DrawnDiagram, type Marks, type Point } from "./drawnDiagram";

const { all, along, attribute, pick } = window.inPage;

const first = <E extends Element>(type: abstract new () => E, selector: string, root: ParentNode): Option.Option<E> => Arr.head(all(type, selector, root));
const has = (root: ParentNode, selector: string): boolean => all(Element, selector, root).length > 0;
const wholeText = (element: Element): string => Option.getOrElse(Option.fromNullOr(element.textContent), () => "");
/** The text of the first element a selector finds, empty when there is none. */
const textIn = (root: ParentNode, selector: string): string => Option.match(first(Element, selector, root), { onNone: () => "", onSome: wholeText });
const middleOf = ({ x, y, width, height }: DOMRect): Point => ({ x: x + width / 2, y: y + height / 2 });
const edgesOf = ({ left, top, right, bottom, width, height }: DOMRect) => ({ left, top, right, bottom, width, height });

const getRoot = (): Option.Option<ShadowRoot> =>
  pipe(
    first(Element, ".jive-activity > div", document),
    Option.flatMap((host) => Option.fromNullOr(host.shadowRoot)),
  );
const FLOW = ".flow:not(.measuring)";
/** What the published workflow calls the models that draft its replies. */
const MODEL_GROUP = "Replies and approved work";
const getStack = (flow: Element) => first(HTMLElement, "[data-step=answer] .badges > .model-stack", flow);
const observedRoots = new WeakMap<ShadowRoot, { clicks: number }>();

/** Counts trusted clicks delivered to `.canvas` on this diagram shadow root without altering event handling. */
function observeCanvasClicks(root: ShadowRoot): number {
  const maybeState = Option.fromUndefinedOr(observedRoots.get(root));
  if (Option.isSome(maybeState)) return maybeState.value.clicks;
  const state = { clicks: 0 };
  observedRoots.set(root, state);
  root.addEventListener(
    "click",
    (event) => {
      if (!event.isTrusted) return;
      if (Option.exists(first(HTMLElement, ".canvas", root), (canvas) => event.composedPath().includes(canvas))) {
        state.clicks++;
      }
    },
    { capture: true, passive: true },
  );
  return state.clicks;
}

/** Whether the answer step shows all four models, with the second one active, and the panels say the same. */
const isGrouped = (root: ShadowRoot, flow: Element): boolean =>
  Option.getOrElse(
    Option.gen(function* () {
      const stack = yield* getStack(flow);
      const label = yield* first(Element, "[data-step=answer] .badges > .model-group-label", flow);
      const panels = yield* first(Element, ".canvas + .model-panels", root);
      const badges = all(Element, ".model", stack);
      const resting = yield* Arr.get(badges, 0);
      const active = yield* Arr.get(badges, 1);
      const glyph = ".glyph[data-symbol=anthropic] > svg > path";
      const restingGlyph = yield* first(Element, glyph, resting);
      const activeGlyph = yield* first(Element, glyph, active);
      const firstBox = resting.getBoundingClientRect();
      const secondBox = active.getBoundingClientRect();
      const chosen = ".model-choice[aria-current=true]";
      return (
        badges.length === 4 &&
        badges
          .filter((badge) => badge !== active)
          .every((badge) => badge.getBoundingClientRect().width < secondBox.width && getComputedStyle(badge, "::after").content === "none") &&
        attribute(active, "data-active") === "true" &&
        attribute(resting, "data-active") === "" &&
        activeGlyph.getBoundingClientRect().width > 0 &&
        attribute(restingGlyph, "d") !== "" &&
        attribute(activeGlyph, "d") === attribute(restingGlyph, "d") &&
        firstBox.top < secondBox.top &&
        firstBox.bottom > secondBox.top &&
        firstBox.width < secondBox.width &&
        wholeText(label) === MODEL_GROUP &&
        label.getBoundingClientRect().bottom <= firstBox.top &&
        getComputedStyle(active, "::after").content !== "none" &&
        attribute(stack, "aria-label").includes(MODEL_GROUP) &&
        attribute(active, "aria-label").includes("Second account") &&
        textIn(panels, `${chosen} .model-connector`) === "Second account" &&
        textIn(panels, `${chosen} .model-allowance`).includes("62.5% remaining") &&
        textIn(panels, "#step-assignments .model-connector") === "Second account" &&
        !has(panels, "input, select, button, [contenteditable], [tabindex]") &&
        panels.scrollWidth <= panels.clientWidth + 1
      );
    }),
    () => false,
  );

/** Whether each of the first step's four ends has its button on its wire, named as the queue it leads to. */
const hasOutcomes = (flow: Element, wires: ReadonlyArray<SVGPathElement>): boolean =>
  Option.exists(first(Element, "[data-step=decide]", flow), (step) => {
    const outcomes = all(Element, ":scope > .outcomes > button.outcome[data-outcome]", step);
    return (
      outcomes.length === 4 &&
      has(step, ":scope > button.comment svg") &&
      has(step, ".task-outline") &&
      !has(flow, ".decision, [marker-end]") &&
      outcomes.every((button) =>
        Option.getOrElse(
          Option.gen(function* () {
            const id = attribute(button, "data-outcome");
            const wire = yield* Arr.findFirst(wires, (wire) => attribute(wire, "data-from") === "node:decide" && attribute(wire, "data-to") === "line:" + id);
            const queue = yield* Arr.findFirst(all(Element, ".count[data-edge]", flow), (label) => attribute(label, "data-edge") === id);
            const guard = yield* first(Element, ".guard", queue);
            const icon = yield* first(Element, "svg", button);
            const tip = icon.getBoundingClientRect();
            const start = along(wire, 0);
            return Math.hypot(start.x - tip.left - tip.width / 2, start.y - tip.bottom) < 1 && wholeText(button) === wholeText(guard);
          }),
          () => false,
        ),
      )
    );
  });

/** Whether the drawing shows what the server counted, in the view that is chosen. */
const hasRuntime = ({
  root,
  flow,
  mode,
  statistic,
}: {
  readonly root: ShadowRoot;
  readonly flow: Element;
  readonly mode: string;
  readonly statistic: string;
}): boolean => {
  const totals = textIn(root, ".workflow-summary .totals");
  const controls = Option.match(first(Element, ".settings", root), { onNone: () => 0, onSome: (settings) => settings.getBoundingClientRect().height });
  const inStep = (selector: string) => Option.match(first(Element, "[data-step=decide]", flow), { onNone: () => "", onSome: (step) => textIn(step, selector) });
  const live =
    mode === "In progress" &&
    controls === 0 &&
    totals.includes("0 waiting") &&
    totals.includes("1 running") &&
    inStep(".running") === "0 running" &&
    !has(flow, ".step-metric, .wait");
  const finished =
    mode === "Finished" &&
    controls > 0 &&
    totals === "1 finished" &&
    inStep(".step-count.finished > .visits") === "1 ran · 100%" &&
    inStep(".step-count.finished > .step-metric") === statistic + ": 2s" &&
    textIn(flow, ".wait") === statistic + ": 1s" &&
    !has(flow, ".running, .queued");
  return (live || finished) && !has(root, ".flow.measuring");
};

const getDrawnDiagram = (): Option.Option<DrawnDiagram> =>
  Option.gen(function* () {
    const root = yield* getRoot();
    const scroller = yield* first(HTMLElement, ".canvas", root);
    const flow = yield* first(Element, FLOW, scroller);
    const stage = yield* Option.fromNullOr(flow.parentElement);
    const canvas = scroller.getBoundingClientRect();
    const boxOf = (selector: string, within: ParentNode) => Option.map(first(Element, selector, within), (element) => element.getBoundingClientRect());
    const center = (selector: string) =>
      pipe(
        boxOf(selector, root),
        Option.filter(({ width, height }) => width > 0 && height > 0),
        Option.map(middleOf),
      );
    /** The first of these whose middle is well inside the canvas. */
    const inView = (selector: string) =>
      Arr.findFirst(
        all(Element, selector, flow).map((element) => middleOf(element.getBoundingClientRect())),
        ({ x, y }) => x > canvas.left + 8 && x < canvas.right - 8 && y > canvas.top + 8 && y < canvas.bottom - 8,
      );
    const maybeKey = first(Element, "#key:not([hidden])", root);
    const maybeEntry = boxOf(`${FLOW} [data-step=decide]`, root);
    const statistic = textIn(root, "[data-control=stat] [aria-pressed=true]");
    const mode = textIn(root, "[data-control=mode] [aria-pressed=true]");
    const percentages = all(Element, "#hint .usage-percent", root).map(wholeText);
    const wires = all(SVGPathElement, ".wires > path", flow);
    const maybeInput = Arr.findFirst(wires, (wire) => attribute(wire, "data-from") === "node:task");
    // Tap the segment below the trigger. Its upper segment shares the waiting badge's touch target.
    const maybeSegment = Option.flatMap(maybeInput, (input) => Arr.findFirst(wires, (wire) => attribute(wire, "data-from") === attribute(input, "data-to")));
    const isTraced = (wire: Element) => wire.classList.contains("traced");
    const shapes = all(Element, `${FLOW} > :not(.wires)`, root);
    const style = getComputedStyle(scroller);
    const frame: DrawnDiagram = {
      kind: "drawn",
      url: location.href,
      ready: document.readyState,
      maybeHostOS: Schema.decodeUnknownOption(Schema.String)(Reflect.get(window, "$$EXPO_DOM_HOST_OS")),
      width: innerWidth,
      height: innerHeight,
      bodyHeight: document.body.clientHeight,
      canvas: edgesOf(canvas),
      scale: new DOMMatrixReadOnly(getComputedStyle(stage).transform).a,
      shapes: shapes.length,
      visibleShapes: shapes
        .map((shape) => shape.getBoundingClientRect())
        .filter(
          ({ width, height, left, top, right, bottom }) =>
            width > 0 &&
            height > 0 &&
            bottom > Math.max(0, canvas.top) &&
            top < Math.min(innerHeight, canvas.bottom) &&
            right > Math.max(0, canvas.left) &&
            left < Math.min(innerWidth, canvas.right),
        ).length,
      steps: all(Element, "[data-step]", flow).map((step) => attribute(step, "data-step")),
      text: Option.match(first(HTMLElement, ".editor", root), { onNone: () => "", onSome: (editor) => editor.innerText.slice(0, 1500) }),
      maybeEntry: Option.map(maybeEntry, ({ left, top }) => ({ x: left - canvas.left, y: top - canvas.top })),
      entryVisible: Option.exists(
        maybeEntry,
        (entry) => entry.top >= canvas.top && entry.bottom <= canvas.bottom && middleOf(entry).x > canvas.left && middleOf(entry).x < canvas.right,
      ),
      maybeStartOffset: Option.map(boxOf(".start", flow), (start) => start.left + start.width / 2 - canvas.left - canvas.width / 2),
      maybeStartCenter: center(".stage > .flow .start"),
      maybeEndCenter: center(".stage > .flow .end"),
      hasRuntime: hasRuntime({ root, flow, mode, statistic }),
      hasOutcomes: hasOutcomes(flow, wires),
      grouped: isGrouped(root, flow),
      maybeFirstChip: center(`${FLOW} [data-step=answer] .model-stack > .model:first-child`),
      maybeActiveChip: center(`${FLOW} [data-step=answer] .model-stack > .model[data-active=true]`),
      firstAccountOpen:
        textIn(root, "#hint strong") === "4 models" &&
        textIn(root, "#hint .usage-plan") === "Claude Max (First account)" &&
        percentages.join(" ") === "100% Unknown" &&
        has(flow, "[data-step=answer] .model:first-child[aria-describedby=hint]"),
      groupOpen:
        textIn(root, "#hint strong") === "4 models" &&
        textIn(root, "#hint .usage-plan") === "Claude Max (Second account)" &&
        percentages.join(" ") === "37.5% 20%" &&
        textIn(root, "#hint .usage-now") === "Now: day 4 of 7",
      nativeScroll:
        scroller.scrollLeft !== 0 || scroller.scrollTop !== 0 || [style.overflowX, style.overflowY].some((value) => value === "auto" || value === "scroll"),
      light: has(root, ".editor.light"),
      fullscreen: Option.isSome(Option.fromNullOr(scroller.closest("dialog.fullscreen[open]"))),
      maybeExpand: center('button.expand[aria-label="Expand workflow"]'),
      maybeExitFullscreen: center('button.exit-fullscreen[aria-label="Exit fullscreen"]'),
      maybeZoomIn: center('button[aria-label="Zoom in"]'),
      maybeResetZoom: center('button[aria-label="Reset zoom"]'),
      maybeNextStart: center("button.next-start"),
      maybeNextEnd: center("button.next-end"),
      maybeKey: center("button.key-toggle"),
      keyOpen: has(root, "button.key-toggle[aria-expanded=true]") && Option.isSome(maybeKey),
      maybeKeyBottom: pipe(
        maybeKey,
        Option.filter(({ scrollHeight, clientHeight }) => scrollHeight > clientHeight),
        Option.map((key) => key.getBoundingClientRect().bottom),
      ),
      statistic,
      mode,
      maybeAverage: center("button[data-stat=average]"),
      maybeOtherMode: center("[data-control=mode] [aria-pressed=false]"),
      maybeInputWire: Option.map(maybeSegment, (segment) => along(segment, 0.5)),
      inputTraced: Option.exists(maybeInput, isTraced) && Option.exists(maybeSegment, isTraced),
      dragging: scroller.classList.contains("dragging"),
      canvasFocused: Option.exists(Option.fromNullOr(root.activeElement), (active) => active === scroller),
      canvasClicks: observeCanvasClicks(root),
      maybeTask: inView("[data-step=decide] .copy .name"),
      maybeLabel: inView("[data-step=decide] > .outcomes > button.outcome"),
      maybeAgentStep: center(`${FLOW} [data-step=answer] .copy .name`),
      maybeSubWorkflow: center(`${FLOW} [data-step=acknowledge] .copy .name`),
      maybeTooltip: Option.map(first(Element, "#hint:not([hidden])", root), (hint) => ({
        side: attribute(hint, "data-side"),
        ...edgesOf(hint.getBoundingClientRect()),
      })),
    };
    return frame;
  });

let maybeMarked = Option.none<Element>();
const getFlow = () => Option.flatMap(getRoot(), (root) => first(Element, FLOW, root));

/** What `run.ts` asks of the page over Android's WebView DevTools, which gets this file as one script. */
const jiveDiagram = {
  read: () =>
    Schema.encodeSync(Frame)(
      Option.getOrElse(getDrawnDiagram(), (): Frame => ({
        kind: "blank",
        url: location.href,
        ready: document.readyState,
        rootChildren: all(Element, "#root > *").length,
      })),
    ),
  /** Marks the open document and its drawing, so a later read tells whether they are still the same ones. */
  mark() {
    maybeMarked = Option.some(Option.getOrThrowWith(getFlow(), () => new Error("No diagram to mark")));
  },
  marks: (): Marks => ({
    document: Option.isSome(maybeMarked),
    drawing: Option.exists(getFlow(), (flow) => Option.exists(maybeMarked, (marked) => marked === flow)),
  }),
  /** Enters or leaves fullscreen and presses Next start at once, before the app has laid out the other view. A tap from outside comes too late for that. */
  switchToNextStart() {
    const root = Option.getOrThrowWith(getRoot(), () => new Error("No diagram to switch"));
    pick(HTMLElement, ":is(button.expand, button.exit-fullscreen):not([hidden])", root).click();
    pick(HTMLElement, "button.next-start", root).click();
  },
};
Object.assign(window, { jiveDiagram });
