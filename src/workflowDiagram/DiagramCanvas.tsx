import "@jive-sh/workflow-platform/dashboard/dashboard.css";
import { activityOfGraph, type WorkflowGraph } from "@jive-sh/workflow-platform";
import {
  graphDifferences, mountActivity, mountWorkflowInspection, workflowWords,
  type ActivityData, type ActivityOptions, type ActivitySelection, type ActivityView, type WorkforceQueries,
} from "@jive-sh/workflow-platform/dashboard/index.ts";
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from "react";
import type { DiagramClient } from "../convex/diagramClient";
import { makeFunctionReference } from "../convex/functions";
import { WORKFLOW_VIEW_QUERIES } from "../organizationWorkflowView";
import { followActivity } from "./activityRuntime";
import { FullscreenOverlay } from "./FullscreenOverlay";
import type { WorkflowDiagramProps } from "./interface";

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

type DiagramCanvasProps = Pick<WorkflowDiagramProps, "workflow" | "source" | "compare" | "panGroup" | "commentCounts" | "onElement" | "onOpenSubWorkflow" | "dark" | "startFullscreen" | "path" | "panel"> & {
  /** Live measurements and run inspection share the organization's connection. */
  readonly connection: DiagramConnection | undefined;
  readonly getVisibleRange?: ActivityOptions["getVisibleRange"];
  readonly onFullscreenChange?: ActivityOptions["onFullscreenChange"];
  readonly activity?: RefObject<ActivityView | null>;
};

interface Child {
  readonly step: string;
  readonly name: string;
}

/** An organization routes child workflows by address. A signed-out review stays inside its published graphs. */
export function DiagramCanvas(props: DiagramCanvasProps) {
  const [trail, setTrail] = useState<readonly Child[]>([]);
  // Kept here so the diagram stays fullscreen when a child, a new version or another theme draws it again.
  const [fullscreen, setFullscreen] = useState(props.startFullscreen === true);
  const [overlay] = useState(() => document.createElement("div"));
  const name = trail.at(-1)?.name ?? props.workflow;
  const graph = props.source.kind === "live" ? props.source.graph : props.source.graphs[name];
  // Remove the previous member snapshot and inspection panel in the same render as a source change.
  const scope = props.source.kind === "live" ? props.connection?.key : undefined;
  const back = trail.at(-2)?.name ?? props.workflow;
  const other = props.compare?.otherGraphs?.[name];
  const comparison = trail.length === 0 ? props.compare
    : other === undefined || graph === undefined ? undefined
    : props.compare?.side === "current" ? { side: "current" as const, current: graph, proposed: other }
    : { side: "proposed" as const, current: other, proposed: graph };

  const path = trail.length === 0 ? null : <nav aria-label="Workflows shown" style={fullscreen ? { ...FULLSCREEN_PATH, colorScheme: props.dark ? "dark" : "light" } : { margin: "0 16px" }}>
    <button type="button" onClick={() => setTrail(trail.slice(0, -1))}>Back to {workflowWords(back)}</button>
    {" "}{[props.workflow, ...trail.map(child => child.name)].map(workflowWords).join(" › ")}
    {other === undefined && props.compare?.side === "proposed" ? " · New workflow" : null}
  </nav>;

  return <>
    {fullscreen ? <FullscreenOverlay overlay={overlay} path={<>{path}{props.path}</>} panel={props.panel} /> : path}
    {graph === undefined ? <p>Sub-workflow unavailable</p> : <ActivityDiagram key={JSON.stringify([name, props.source.kind, scope])} {...props} graph={graph} compare={comparison}
      fullscreen={fullscreen} overlay={overlay} onFullscreenChange={async open => { setFullscreen(open); await props.onFullscreenChange?.(open); }}
      onElement={element => props.onElement(trail.length === 0 ? element : { ...element, subSteps: trail.map(child => child.step) })}
      onNavigate={child => setTrail([...trail, child])} />}
  </>;
}

/** At the foot of a fullscreen diagram, clear of its toolbar. */
const FULLSCREEN_PATH: CSSProperties = {
  position: "fixed", left: 0, right: 0, bottom: 0, padding: "12px 16px", borderTop: "1px solid GrayText", background: "Canvas", color: "CanvasText",
};

function ActivityDiagram(props: DiagramCanvasProps & {
  readonly graph: WorkflowGraph;
  readonly onNavigate: (child: Child) => void;
  readonly fullscreen: boolean;
  readonly overlay: HTMLElement;
}) {
  const host = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const picker = useRef<HTMLSelectElement>(null);
  const pie = useRef<HTMLDivElement>(null);
  const localView = useRef<ActivityView | null>(null);
  const view = props.activity ?? localView;
  const renderedCounts = useRef(props.commentCounts);
  const latest = useRef(props);
  latest.current = props;
  const definition = JSON.stringify(props.graph);
  const comparison = JSON.stringify(props.compare);
  const live = props.source.kind === "live";
  // Before the browser paints, so replacing a fullscreen diagram never shows the page behind it.
  useLayoutEffect(() => {
    const element = host.current;
    if (element === null || panel.current === null || picker.current === null || pie.current === null) return;
    const { graph, compare, connection, panGroup, dark } = latest.current;
    const workflow = activityOfGraph(graph);
    const comparison = compare === undefined ? undefined : { differences: graphDifferences(compare), side: compare.side };
    const client = live ? connection?.open() : undefined;
    const inspection = mountWorkflowInspection({
      graph, dark, compare: comparison,
      elements: { panel: panel.current, picker: picker.current, pie: pie.current },
      ...(client === undefined ? {} : { client, queries: QUERIES }),
    });
    const onComment = (selection: ActivitySelection) => {
      inspection.select(selection);
      latest.current.onElement(selection);
    };
    const onSelect = (selection: ActivitySelection) => {
      const step = graph.steps.find(candidate => selection.key === `step:${candidate.id}`);
      if (step?.workflow === undefined) return onComment(selection);
      if (latest.current.onOpenSubWorkflow !== undefined) latest.current.onOpenSubWorkflow(step.id);
      else latest.current.onNavigate({ step: step.id, name: step.workflow.name });
    };
    const data: ActivityData = {
      workflow, dark, onComment, onSelect, compare: comparison,
    };
    renderedCounts.current = latest.current.commentCounts;
    const mounted = mountActivity({
      ...data, element, panGroup, getVisibleRange: latest.current.getVisibleRange,
      fullscreen: latest.current.fullscreen, overlay: latest.current.overlay,
      onFullscreenChange: async open => { await latest.current.onFullscreenChange?.(open); }, commentCounts: renderedCounts.current,
    });
    // The Expo WebView grows with its contents. Limit the canvas independently of that measurement.
    mounted.scroller.style.maxHeight = "min(640px, 75svh)";
    view.current = mounted;
    const stop = client === undefined ? undefined : followActivity({
      client, workflow: graph.name,
      onSnapshot: runtime => mounted.update({ ...data, runtime, commentCounts: latest.current.commentCounts }),
      onError: () => mounted.update({ ...data, commentCounts: latest.current.commentCounts }),
    });
    return () => {
      stop?.();
      inspection.destroy();
      void client?.close();
      mounted.destroy();
      view.current = null;
    };
  }, [definition, comparison, live, props.connection?.key, props.dark, props.panGroup]);

  useEffect(() => {
    if (props.commentCounts === renderedCounts.current) return;
    renderedCounts.current = props.commentCounts;
    view.current?.setCommentCounts(props.commentCounts);
  }, [props.commentCounts]);
  return <>
    <div ref={host} className="jive-activity" style={{ minWidth: 0, width: "100%" }} />
    <div ref={panel} aria-live="polite" style={{ margin: "0 16px", overflowWrap: "anywhere" }} />
    <select ref={picker} aria-label="Figure" hidden={!live} style={{ alignSelf: "flex-start", margin: "0 16px", fontSize: 15, padding: "6px 8px" }} />
    <div ref={pie} style={{ padding: "0 16px" }} />
  </>;
}
