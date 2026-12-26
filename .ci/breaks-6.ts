const PAGES = "src/pages/workflowPages.test.tsx";
const PROPS = "src/workflowDiagram/webviewProps.test.ts";
const APP = "src/workflowDiagram/index.tsx";
const CANVAS = "src/workflowDiagram/DiagramCanvas.tsx";
const REVIEW = "src/publicReview/index.web.tsx";

export const breaks = [
  // What the app hands its webview
  { what: "a diagram isn't told its organization's server", file: APP, from: `colors: { background: palette.background, text: palette.color }, maybeServer,`, to: `colors: { background: palette.background, text: palette.color }, maybeServer: Option.none(),`, tests: PAGES },
  { what: "a proposal's diagram is given a server", file: "src/pages/OrganizationWorkflows.tsx", from: `maybeOrganization={source.kind === "live" ? Option.some(organization) : Option.none()}`, to: `maybeOrganization={Option.some(organization)}`, tests: PAGES },
  { what: "two diagrams side by side don't pan together", file: APP, from: `isPanShared: Option.isSome(props.maybePanGroup),`, to: `isPanShared: false,`, tests: PAGES },
  { what: "the app can't call the webview's functions", file: APP, from: `<WorkflowDiagramDom ref={diagram} {...data}`, to: `<WorkflowDiagramDom ref={() => {}} {...data}`, tests: PAGES },
  { what: "a step's workflow doesn't open from the webview", file: APP, from: `props.maybeOnOpenSubWorkflow.value(step);`, to: `return;`, tests: PAGES },
  { what: "a tap in the webview doesn't reach the page", file: APP, from: `onElement={async (tapped) => props.onElement(tapped)}`, to: `onElement={async () => {}}`, tests: PAGES },
  { what: "what is none is sent to the webview", file: "src/workflowDiagram/webviewProps.ts", from: `maybeExpandedHeight: Schema.OptionFromOptionalKey(Schema.Number),`, to: `maybeExpandedHeight: Schema.OptionFromNullOr(Schema.Number),`, tests: PROPS },
  { what: "a graph crosses changed", file: "src/workflowDiagram/graph.ts", from: `Array.isArray(value.steps)`, to: `Array.isArray(value.steps) && value.steps.length === 0`, tests: PROPS },
  // The website's diagram
  { what: "Escape doesn't close what is drawn over a fullscreen diagram", file: "src/workflowDiagram/FullscreenOverlay.tsx", from: `      maybeClose.value();\n`, to: ``, tests: "browser:workflowFullscreen workflowPage" },
  { what: "the focus stays outside what opens over the diagram", file: "src/workflowDiagram/FullscreenOverlay.tsx", from: `      overlay.focus({ preventScroll: true });\n`, to: ``, tests: "browser:workflowFullscreen workflowPage" },
  { what: "a new comment isn't counted on its element", file: CANVAS, from: `view.current.value.setCommentCounts(commentCounts);`, to: `return;`, tests: "browser:workflowPage" },
  { what: "a step's workflow doesn't open in a review", file: CANVAS, from: `onNone: () => latest.current.onNavigate(child)`, to: `onNone: () => {}`, tests: "browser:workflowFullscreen" },
  { what: "a new workflow of a proposal isn't marked", file: CANVAS, from: `{isNew && " · New workflow"}`, to: ``, tests: "browser:publicReview" },
  { what: "a tap in a step's workflow loses the step", file: CANVAS, from: `subSteps: trail.map((child) => child.step)`, to: `subSteps: []`, tests: "browser:publicReview" },
  { what: "the two versions of a review are swapped", file: REVIEW, from: `side: side === "today" ? "current" : "proposed", otherGraphs`, to: `side: side === "today" ? "proposed" : "current", otherGraphs`, tests: "browser:publicReview" },
  { what: "every address opens as a review, with no sign-in", file: REVIEW, from: `  if (!pathname.startsWith(REVIEW_PATH)) return Option.none();\n`, to: ``, tests: "browser:keptCopies" },
  // The app's webview, on Android
  { what: "the app gives the webview no token", file: APP, from: `onSome: accessTokenFor })}`, to: `onSome: async () => AccessTokenAnswer.Unreachable() })}`, tests: "emulator" },
  { what: "the webview isn't told which part of it shows", file: APP, from: `Promise.resolve(viewportHeight).then(getVisibleRange)`, to: `Promise.resolve(viewportHeight).then(() => Option.none<{ readonly top: number; readonly bottom: number }>())`, tests: "emulator" },
  { what: "Android's Back doesn't reach the webview", file: APP, from: `onNone: () => callDiagram("dismiss")`, to: `onNone: () => {}`, tests: "emulator" },
];
