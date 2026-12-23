import "bpmn-js/dist/assets/diagram-js.css";
import "bpmn-js/dist/assets/bpmn-js.css";
import "@jive-sh/workflow-platform/dashboard/dashboard.css";
import { graphDifferences, mountWorkflowView, type WorkflowView, type WorkforceQueries } from "@jive-sh/workflow-platform/dashboard/index.ts";
import type { ConvexClient } from "convex/browser";
import { makeFunctionReference } from "convex/server";
import { useEffect, useRef, useState } from "react";
import { WORKFLOW_VIEW_QUERIES } from "../organizationWorkflowView";
import type { TappedElement, WorkflowDiagramProps } from "./interface";
import { ActivityCanvas } from "./ActivityCanvas";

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
export interface DiagramConnection {
  readonly key: string;
  readonly open: () => ConvexClient;
}

export type DiagramCanvasProps = Pick<WorkflowDiagramProps, "workflow" | "source" | "compare" | "panGroup" | "commentCounts" | "onElement" | "onOpenSubWorkflow" | "dark"> & {
  /** Live measurements and run inspection require the organization's connection. */
  readonly connection: DiagramConnection | undefined;
  /** Why the diagram couldn't be drawn, or undefined once it is. */
  readonly onProblem: (problem: string | undefined) => void;
};

export function DiagramCanvas(props: DiagramCanvasProps) {
  const [inspecting, setInspecting] = useState(false);
  return <>
    <button type="button" aria-pressed={inspecting} onClick={() => setInspecting(!inspecting)}
      style={{ alignSelf: "flex-start", margin: "0 16px", padding: "8px 12px", color: "inherit", background: "transparent", border: "1px solid", borderRadius: 8, cursor: "pointer" }}>
      {inspecting ? "Back to activity" : props.source.kind === "live" ? "Inspect runs and access" : "Inspect definition and access"}
    </button>
    {inspecting ? <InspectionCanvas {...props} /> : <ActivityCanvas {...props} />}
  </>;
}

/** Load the detailed panels, transcripts and all-time charts only while the reader is inspecting the workflow. */
function InspectionCanvas(props: DiagramCanvasProps) {
  const canvas = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const picker = useRef<HTMLSelectElement>(null);
  const pie = useRef<HTMLDivElement>(null);
  const view = useRef<WorkflowView | null>(null);
  const onElement = useRef(props.onElement);
  onElement.current = props.onElement;
  const onOpenSubWorkflow = useRef(props.onOpenSubWorkflow);
  onOpenSubWorkflow.current = props.onOpenSubWorkflow;
  const onProblem = useRef(props.onProblem);
  onProblem.current = props.onProblem;
  const connection = useRef(props.connection);
  connection.current = props.connection;
  const routesSubWorkflows = props.onOpenSubWorkflow !== undefined;
  const counts = useRef(props.commentCounts);
  counts.current = props.commentCounts;
  const connectionKey = props.connection?.key;
  const sourceKey = JSON.stringify(props.source);
  const compareKey = JSON.stringify(props.compare ?? null);

  useEffect(() => {
    if (canvas.current === null || panel.current === null || picker.current === null || pie.current === null) return;
    if (props.source.kind === "live" && connection.current === undefined) return;
    const elements = { canvas: canvas.current, panel: panel.current, picker: picker.current, pie: pie.current };
    const frame = elements.canvas.parentElement;
    if (frame === null) return;
    let cancelled = false;
    let waitingForLayout = true;
    let client: ConvexClient | undefined;
    onProblem.current(undefined);

    const mountWhenLaidOut = () => {
      // During the Android WebView's first layout, the 75% touch frame rounds down to zero at a height of one pixel.
      if (!waitingForLayout || frame.clientWidth === 0 || window.innerHeight < 2) return;
      stopWaitingForLayout();
      client = props.source.kind === "live" ? connection.current?.open() : undefined;
      const common = {
        workflow: props.workflow,
        elements,
        dark: props.dark,
        touch: true,
        // The page heads itself with the workflow's description, so the diagram leaves its own copy out.
        showDescription: false,
        ...(props.compare === undefined ? {} : {
          compare: {
            differences: graphDifferences({ current: props.compare.current, proposed: props.compare.proposed }),
            side: props.compare.side,
            ...(props.compare.otherGraphs === undefined ? {} : { otherGraphs: props.compare.otherGraphs }),
          },
        }),
        ...(props.panGroup === undefined ? {} : { panGroup: props.panGroup }),
        ...(routesSubWorkflows ? { onOpenSubWorkflow: (step: string) => onOpenSubWorkflow.current?.(step) } : {}),
        comments: { counts: counts.current as ReadonlyMap<never, number>, onOpen: (tapped: TappedElement) => onElement.current(tapped) },
      };
      const mounting = client !== undefined ? mountWorkflowView({ ...common, client, queries: QUERIES }) : props.source.kind === "static" ? mountWorkflowView({ ...common, graphs: props.source.graphs }) : undefined;
      mounting?.then(
        (mounted) => {
          if (cancelled) mounted.destroy();
          else {
            view.current = mounted;
            mounted.setCommentCounts({ workflow: props.workflow, counts: counts.current as ReadonlyMap<never, number> });
          }
        },
        (cause: unknown) => {
          if (!cancelled) onProblem.current(cause instanceof Error ? cause.message : String(cause));
        },
      );
    };
    const observer = new ResizeObserver(mountWhenLaidOut);
    const stopWaitingForLayout = () => {
      waitingForLayout = false;
      observer.disconnect();
      window.removeEventListener("resize", mountWhenLaidOut);
    };
    observer.observe(frame);
    window.addEventListener("resize", mountWhenLaidOut);
    mountWhenLaidOut();
    return () => {
      cancelled = true;
      stopWaitingForLayout();
      view.current?.destroy();
      view.current = null;
      void client?.close();
      for (const element of Object.values(elements)) element.replaceChildren();
    };
    // The source and comparison are compared by value, so a new object with the same graphs draws nothing again.
  }, [props.workflow, props.dark, props.panGroup, sourceKey, compareKey, connectionKey, routesSubWorkflows]);

  useEffect(() => {
    view.current?.setCommentCounts({ workflow: props.workflow, counts: props.commentCounts as ReadonlyMap<never, number> });
  }, [props.commentCounts, props.workflow]);

  return (
    <>
      <select ref={picker} aria-label="Figure" style={{ alignSelf: "flex-start", margin: "0 16px", fontSize: 15, padding: "6px 8px" }} />
      <div style={{ overflowX: "auto" }}><div ref={canvas} /></div>
      <div ref={pie} style={{ padding: "0 16px" }} />
      <div ref={panel} style={{ margin: "0 16px" }} />
    </>
  );
}
