import "bpmn-js/dist/assets/diagram-js.css";
import "bpmn-js/dist/assets/bpmn-js.css";
import "@jive-sh/workflow-platform/dashboard/dashboard.css";
import { graphDifferences, mountWorkflowView, type WorkflowView, type WorkforceQueries } from "@jive-sh/workflow-platform/dashboard/index.ts";
import { makeFunctionReference } from "convex/server";
import { useEffect, useRef, useState } from "react";
import { WORKFLOW_VIEW_QUERIES } from "../organizationWorkflowView";
import { organizationServers } from "../server";
import { Dim, Row } from "../theme/rows";
import type { WorkflowDiagramProps } from "./interface";

export type { TappedElement, WorkflowDiagramProps } from "./interface";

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
 * On the website, the workflow platform's own diagram, drawn into this component's elements: pinch and pan on a phone,
 * the version's figures when it is running, its differences from the other version, and comment counts. It is drawn
 * again when the workflow, version or theme changes; comment counts change in place.
 */
export function WorkflowDiagram(props: WorkflowDiagramProps) {
  const canvas = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const picker = useRef<HTMLSelectElement>(null);
  const pie = useRef<HTMLDivElement>(null);
  const view = useRef<WorkflowView | null>(null);
  const onElement = useRef(props.onElement);
  onElement.current = props.onElement;
  const onOpenSubWorkflow = useRef(props.onOpenSubWorkflow);
  onOpenSubWorkflow.current = props.onOpenSubWorkflow;
  const routesSubWorkflows = props.onOpenSubWorkflow !== undefined;
  const counts = useRef(props.commentCounts);
  counts.current = props.commentCounts;
  const [problem, setProblem] = useState<string>();
  const url = props.organization?.convexServer?.url;
  const organizationName = props.organization?.name;
  const sourceKey = JSON.stringify(props.source);
  const compareKey = JSON.stringify(props.compare ?? null);

  useEffect(() => {
    if (canvas.current === null || panel.current === null || picker.current === null || pie.current === null) return;
    if (props.source.kind === "live" && (url === undefined || organizationName === undefined)) return;
    const elements = { canvas: canvas.current, panel: panel.current, picker: picker.current, pie: pie.current };
    let cancelled = false;
    const client = props.source.kind === "live" && url !== undefined && organizationName !== undefined ? organizationServers.browserClientFor({ organization: organizationName, url }) : undefined;
    const common = {
      workflow: props.workflow,
      elements,
      dark: props.dark,
      // Fitted to its pane whatever its width, with pinch, Fit and the mouse's own zoom and drag: one look on every screen.
      touch: true,
      ...(props.compare === undefined ? {} : { compare: { differences: graphDifferences({ current: props.compare.current, proposed: props.compare.proposed }), side: props.compare.side } }),
      ...(routesSubWorkflows ? { onOpenSubWorkflow: (step: string) => onOpenSubWorkflow.current?.(step) } : {}),
      comments: { counts: counts.current as ReadonlyMap<never, number>, onOpen: (tapped: { readonly workflow: string; readonly key: string; readonly label: string }) => onElement.current(tapped) },
    };
    setProblem(undefined);
    const mounting = client !== undefined ? mountWorkflowView({ ...common, client, queries: QUERIES }) : props.source.kind === "static" ? mountWorkflowView({ ...common, graphs: props.source.graphs }) : undefined;
    mounting?.then(
      (mounted) => {
        if (cancelled) mounted.destroy();
        else view.current = mounted;
      },
      (cause: unknown) => {
        if (!cancelled) setProblem(cause instanceof Error ? cause.message : String(cause));
      },
    );
    return () => {
      cancelled = true;
      view.current?.destroy();
      view.current = null;
      void client?.close();
      for (const element of Object.values(elements)) element.replaceChildren();
    };
    // The source and comparison are compared by value, so a new object with the same graphs draws nothing again.
  }, [props.workflow, props.dark, sourceKey, compareKey, url, organizationName, routesSubWorkflows]);

  useEffect(() => {
    view.current?.setCommentCounts({ workflow: props.workflow, counts: props.commentCounts as ReadonlyMap<never, number> });
  }, [props.commentCounts, props.workflow]);

  return (
    <div className="jive-workflow-diagram" style={{ display: "flex", flexDirection: "column", gap: 12, padding: "8px 0" }}>
      {problem === undefined ? null : <Row><Dim>{`Couldn’t draw the diagram: ${problem}`}</Dim></Row>}
      <select ref={picker} aria-label="Figure" style={{ alignSelf: "flex-start", margin: "0 16px", fontSize: 15, padding: "6px 8px" }} />
      <div style={{ overflowX: "auto" }}><div ref={canvas} /></div>
      <div ref={pie} style={{ padding: "0 16px" }} />
      <div ref={panel} style={{ margin: "0 16px" }} />
    </div>
  );
}
