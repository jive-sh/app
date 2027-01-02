import "@jive-sh/workflow-platform/dashboard/dashboard.css";
import { activityOfGraph, type ActivityRuntime, type WorkflowGraph } from "@jive-sh/workflow-platform";
import {
  ACTIVITY_DEFAULTS,
  ACTIVITY_VIEW_DEFAULTS,
  graphDifferences,
  INSPECTION_DEFAULTS,
  mountActivity,
  mountWorkflowInspection,
  workflowWords,
  type ActivityData,
  type ActivitySelection,
  type ActivityView,
  type VisibleRange,
  type WorkforceQueries,
} from "@jive-sh/workflow-platform/dashboard/index.ts";
import { Array as Arr, Option } from "effect";
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from "react";
import type { DiagramClient } from "../convex/diagramClient";
import { makeFunctionReference } from "../convex/functions";
import { useElementRef } from "../elementRef";
import { ignore } from "../ignore";
import { WORKFLOW_VIEW_QUERIES } from "../organizationWorkflowView";
import { useStableMaybe } from "../stableMaybe";
import { createTimer } from "../timer";
import { activityServerOf, followActivity } from "./activityRuntime";
import { FullscreenOverlay } from "./FullscreenOverlay";
import type { WorkflowComparison, WorkflowDiagramProps } from "./interface";
import type { PageVisibility } from "./visibility";

/** The organization's member reads, under the names the dashboard calls them by. */
const QUERIES: WorkforceQueries = {
  workflow: makeFunctionReference(WORKFLOW_VIEW_QUERIES.workflow),
  counts: makeFunctionReference(WORKFLOW_VIEW_QUERIES.counts),
  tasksAt: makeFunctionReference(WORKFLOW_VIEW_QUERIES.tasksAt),
  stepStats: makeFunctionReference(WORKFLOW_VIEW_QUERIES.stepStats),
  stepRuns: makeFunctionReference(WORKFLOW_VIEW_QUERIES.stepRuns),
  task: makeFunctionReference(WORKFLOW_VIEW_QUERIES.task),
};

/**
 * The organization's server a live diagram reads, opened however the page signs in to it: the website from its own
 * session, the app's webview by asking the app for each token. `key` names the server and account, so a new one draws
 * the diagram again.
 */
interface DiagramConnection {
  readonly key: string;
  readonly open: () => DiagramClient;
}

interface DiagramCanvasProps extends Omit<WorkflowDiagramProps, "maybeOrganization" | "address"> {
  /** Live measurements and run inspection share the organization's connection. */
  readonly maybeConnection: Option.Option<DiagramConnection>;
  /** Where the page scrolls the diagram, for a webview that can't see it. */
  readonly maybeGetVisibleRange: Option.Option<VisibleRange>;
  readonly onFullscreenChange: (isFullscreen: boolean) => Promise<void>;
  /** Holds the renderer's own handle while the diagram is drawn. */
  readonly view: RefObject<Option.Option<ActivityView>>;
  /** Live measurements are followed only while the diagram can be seen. */
  readonly visibility: PageVisibility;
}

interface Child {
  readonly step: string;
  readonly name: string;
}

/** What `trail` compares: the given versions at its start, and further in the same workflow of the other version. */
function comparisonAt({ side, otherGraphs }: WorkflowComparison, name: string, graph: WorkflowGraph): Option.Option<WorkflowComparison> {
  return Option.map(Option.fromUndefinedOr(otherGraphs[name]), (other) =>
    side === "current" ? { side, current: graph, proposed: other, otherGraphs } : { side, current: other, proposed: graph, otherGraphs },
  );
}

/** An organization routes child workflows by address. A signed-out review stays inside its published graphs. */
export function DiagramCanvas(props: DiagramCanvasProps) {
  const [trail, setTrail] = useState<ReadonlyArray<Child>>([]);
  // Kept here so the diagram stays fullscreen when a child, a new version or another theme draws it again.
  const [fullscreen, setFullscreen] = useState(props.startFullscreen);
  const [overlay] = useState(() => document.createElement("div"));
  const names: Arr.NonEmptyReadonlyArray<string> = [props.workflow, ...trail.map((child) => child.name)];
  const name = Arr.lastNonEmpty(names);
  const maybeGraph = props.source.kind === "live" ? Option.some(props.source.graph) : Option.fromUndefinedOr(props.source.graphs[name]);
  // Remove the previous member snapshot and inspection panel in the same render as a source change.
  const scope = props.source.kind === "live" ? Option.match(props.maybeConnection, { onNone: () => "", onSome: ({ key }) => key }) : "";
  const isAtStart = trail.length === 0;
  const isNew = Option.exists(props.maybeCompare, ({ side, otherGraphs }) => side === "proposed" && !(name in otherGraphs));
  const comparisonOf = (graph: WorkflowGraph) =>
    isAtStart ? props.maybeCompare : Option.flatMap(props.maybeCompare, (compare) => comparisonAt(compare, name, graph));

  const path = isAtStart ? (
    <></>
  ) : (
    <nav aria-label="Workflows shown" style={fullscreen ? { ...FULLSCREEN_PATH, colorScheme: props.dark ? "dark" : "light" } : { margin: "0 16px" }}>
      <button type="button" onClick={() => setTrail(trail.slice(0, -1))}>
        Back to {workflowWords(Option.getOrElse(Arr.get(names, names.length - 2), () => props.workflow))}
      </button>{" "}
      {names.map(workflowWords).join(" › ")}
      {isNew && " · New workflow"}
    </nav>
  );

  return (
    <>
      {fullscreen ? (
        <FullscreenOverlay
          overlay={overlay}
          path={
            <>
              {path}
              {props.path}
            </>
          }
          maybePanel={props.maybePanel}
        />
      ) : (
        path
      )}
      {Option.match(maybeGraph, {
        onNone: () => <p>Sub-workflow unavailable</p>,
        onSome: (graph) => (
          <ActivityDiagram
            key={JSON.stringify([name, props.source.kind, scope])}
            {...props}
            graph={graph}
            maybeCompare={comparisonOf(graph)}
            fullscreen={fullscreen}
            overlay={overlay}
            onFullscreenChange={async (open) => {
              setFullscreen(open);
              await props.onFullscreenChange(open);
            }}
            onElement={(element) => props.onElement({ ...element, subSteps: trail.map((child) => child.step) })}
            onNavigate={(child) => setTrail([...trail, child])}
          />
        ),
      })}
    </>
  );
}

/** The chart is drawn 460 wide. Past that it only grows, until one slice fills a wide page with a circle. */
const PIE_MAX_WIDTH = 460;
/** At the foot of a fullscreen diagram, clear of its toolbar. */
const FULLSCREEN_PATH: CSSProperties = {
  position: "fixed",
  left: 0,
  right: 0,
  bottom: 0,
  padding: "12px 16px",
  borderTop: "1px solid GrayText",
  background: "Canvas",
  color: "CanvasText",
};

function ActivityDiagram(
  props: DiagramCanvasProps & {
    readonly graph: WorkflowGraph;
    readonly onNavigate: (child: Child) => void;
    readonly fullscreen: boolean;
    readonly overlay: HTMLElement;
  },
) {
  const host = useElementRef<HTMLDivElement>();
  const panel = useElementRef<HTMLDivElement>();
  const picker = useElementRef<HTMLSelectElement>();
  const pie = useElementRef<HTMLDivElement>();
  const { view, commentCounts, dark } = props;
  // A page gives a new Option each time it is drawn. Mounting the diagram again for one would lose its pan and zoom.
  const maybePanGroup = useStableMaybe(props.maybePanGroup);
  const renderedCounts = useRef(commentCounts);
  const latest = useRef(props);
  latest.current = props;
  const definition = JSON.stringify(props.graph);
  const comparison = JSON.stringify(props.maybeCompare);
  const live = props.source.kind === "live";
  const connectionKey = Option.match(props.maybeConnection, { onNone: () => "", onSome: ({ key }) => key });
  // Before the browser paints, so replacing a fullscreen diagram never shows the page behind it.
  useLayoutEffect(() => {
    const maybeElements = Option.all({ host: host.getElement(), panel: panel.getElement(), picker: picker.getElement(), pie: pie.getElement() });
    if (Option.isNone(maybeElements)) return () => {};
    const { host: element, ...elements } = maybeElements.value;
    const { graph, maybeCompare, maybeConnection, maybeGetVisibleRange } = latest.current;
    const maybeDifferences = Option.map(maybeCompare, (versions) => ({ differences: graphDifferences(versions), side: versions.side }));
    const maybeClient = Option.map(
      Option.filter(maybeConnection, () => live),
      ({ open }) => open(),
    );
    let maybeReadings = Option.none<ActivityRuntime>();
    const inspection = mountWorkflowInspection({
      ...INSPECTION_DEFAULTS,
      graph,
      dark,
      elements,
      maybeCompare: maybeDifferences,
      maybeLive: Option.map(maybeClient, (client) => ({ client, queries: QUERIES })),
      findDiagramReadings: () => maybeReadings,
    });
    const onComment = (selection: ActivitySelection) => {
      inspection.select(selection);
      latest.current.onElement({ ...selection, subSteps: [] });
    };
    const onSelect = (selection: ActivitySelection) => {
      const maybeStep = Arr.findFirst(graph.steps, (candidate) =>
        Option.map(
          Option.filter(Option.fromUndefinedOr(candidate.workflow), () => selection.key === `step:${candidate.id}`),
          ({ name }) => ({ step: candidate.id, name }),
        ),
      );
      if (Option.isNone(maybeStep)) return onComment(selection);
      const child = maybeStep.value;
      Option.match(latest.current.maybeOnOpenSubWorkflow, { onNone: () => latest.current.onNavigate(child), onSome: (open) => open(child.step) });
    };
    const data: ActivityData = {
      ...ACTIVITY_DEFAULTS,
      workflow: activityOfGraph(graph),
      theme: dark ? "dark" : "light",
      maybeOnComment: Option.some(onComment),
      maybeOnSelect: Option.some(onSelect),
      maybeCompare: maybeDifferences,
    };
    renderedCounts.current = latest.current.commentCounts;
    const mounted = mountActivity({
      ...ACTIVITY_VIEW_DEFAULTS,
      ...data,
      element,
      fullscreen: latest.current.fullscreen,
      maybeOverlay: Option.some(latest.current.overlay),
      maybePanGroup,
      maybeGetVisibleRange,
      maybeOnFullscreenChange: Option.some((isFullscreen) => latest.current.onFullscreenChange(isFullscreen)),
      commentCounts: renderedCounts.current,
    });
    /** An update replaces all that the diagram shows, so it gives the readings, none after a failed read, with everything else. */
    const show = (readings: Pick<ActivityData, "maybeRuntime" | "maybeReadFinished">) => {
      maybeReadings = readings.maybeRuntime;
      mounted.update({ ...data, ...readings, commentCounts: latest.current.commentCounts });
    };
    // The Expo WebView grows with its contents. Limit the canvas independently of that measurement.
    mounted.scroller.style.maxHeight = "min(640px, 75svh)";
    view.current = Option.some(mounted);
    const maybeStop = Option.map(maybeClient, (client) =>
      followActivity({
        server: activityServerOf(client),
        workflow: graph.name,
        visibility: latest.current.visibility,
        now: Date.now,
        timer: createTimer(),
        onReadings: ({ runtime, maybeReadFinished }) => show({ maybeRuntime: Option.some(runtime), maybeReadFinished }),
        onError: () => show({ maybeRuntime: Option.none(), maybeReadFinished: Option.none() }),
      }),
    );
    return () => {
      if (Option.isSome(maybeStop)) maybeStop.value();
      inspection.destroy();
      if (Option.isSome(maybeClient)) maybeClient.value.close().catch(ignore);
      mounted.destroy();
      view.current = Option.none();
    };
  }, [definition, comparison, live, connectionKey, dark, maybePanGroup, view, host, panel, picker, pie]);

  useEffect(() => {
    if (commentCounts === renderedCounts.current) return;
    renderedCounts.current = commentCounts;
    if (Option.isSome(view.current)) view.current.value.setCommentCounts(commentCounts);
  }, [commentCounts, view]);
  return (
    <>
      <div ref={host.attach} className="jive-activity" style={{ minWidth: 0, width: "100%" }} />
      <div ref={panel.attach} aria-live="polite" style={{ margin: "0 16px", overflowWrap: "anywhere" }} />
      <select ref={picker.attach} aria-label="Figure" hidden={!live} style={{ alignSelf: "flex-start", margin: "0 16px", fontSize: 15, padding: "6px 8px" }} />
      <div ref={pie.attach} style={{ maxWidth: PIE_MAX_WIDTH, padding: "0 16px" }} />
    </>
  );
}
