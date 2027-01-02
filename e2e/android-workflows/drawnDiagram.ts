import { Schema } from "effect";

const Point = Schema.Struct({ x: Schema.Number, y: Schema.Number });
export type Point = typeof Point.Type;
const box = { left: Schema.Number, top: Schema.Number, right: Schema.Number, bottom: Schema.Number, width: Schema.Number, height: Schema.Number };
/** The middle of a control or a part of the drawing, none when it isn't shown. */
const MaybePoint = Schema.OptionFromOptionalKey(Point);

/** Everything a check reads of the workflow's diagram in its WebView, at one moment. Places are in the WebView's window. */
const DrawnDiagram = Schema.Struct({
  kind: Schema.Literal("drawn"),
  url: Schema.String,
  ready: Schema.String,
  maybeHostOS: Schema.OptionFromOptionalKey(Schema.String),
  width: Schema.Number,
  height: Schema.Number,
  bodyHeight: Schema.Number,
  canvas: Schema.Struct(box),
  scale: Schema.Number,
  shapes: Schema.Number,
  visibleShapes: Schema.Number,
  steps: Schema.Array(Schema.String),
  text: Schema.String,
  /** Where the first step is from the canvas's corner, none in a workflow without a `decide` step. */
  maybeEntry: MaybePoint,
  /** Whether the first step is in the canvas. Its four labels make it wider than a phone, so from side to side only its middle has to be. */
  entryVisible: Schema.Boolean,
  /** How far the start is from the middle of the canvas, sideways. */
  maybeStartOffset: Schema.OptionFromOptionalKey(Schema.Number),
  maybeStartCenter: MaybePoint,
  maybeEndCenter: MaybePoint,
  hasRuntime: Schema.Boolean,
  hasOutcomes: Schema.Boolean,
  grouped: Schema.Boolean,
  groupOpen: Schema.Boolean,
  firstAccountOpen: Schema.Boolean,
  maybeFirstChip: MaybePoint,
  maybeActiveChip: MaybePoint,
  nativeScroll: Schema.Boolean,
  light: Schema.Boolean,
  fullscreen: Schema.Boolean,
  maybeExpand: MaybePoint,
  maybeExitFullscreen: MaybePoint,
  maybeZoomIn: MaybePoint,
  maybeResetZoom: MaybePoint,
  maybeNextStart: MaybePoint,
  maybeNextEnd: MaybePoint,
  maybeKey: MaybePoint,
  keyOpen: Schema.Boolean,
  /** Where the open key ends, none unless it scrolls. */
  maybeKeyBottom: Schema.OptionFromOptionalKey(Schema.Number),
  /** The pressed statistic and view, empty when none is. */
  statistic: Schema.String,
  mode: Schema.String,
  maybeAverage: MaybePoint,
  maybeOtherMode: MaybePoint,
  maybeInputWire: MaybePoint,
  inputTraced: Schema.Boolean,
  dragging: Schema.Boolean,
  canvasFocused: Schema.Boolean,
  canvasClicks: Schema.Number,
  maybeTask: MaybePoint,
  maybeLabel: MaybePoint,
  /** The agent step that the check opens, and the step that runs a workflow. Either can be outside the canvas. */
  maybeAgentStep: MaybePoint,
  maybeSubWorkflow: MaybePoint,
  maybeTooltip: Schema.OptionFromOptionalKey(Schema.Struct({ side: Schema.String, ...box })),
});
export type DrawnDiagram = typeof DrawnDiagram.Type;

/** What the WebView shows: the diagram, or a page on which none is drawn yet. */
export const Frame = Schema.Union([
  DrawnDiagram,
  Schema.Struct({ kind: Schema.Literal("blank"), url: Schema.String, ready: Schema.String, rootChildren: Schema.Number }),
]);
export type Frame = typeof Frame.Type;

/** Whether the document and the drawing are the ones that were marked. */
export const Marks = Schema.Struct({ document: Schema.Boolean, drawing: Schema.Boolean });
export type Marks = typeof Marks.Type;
