import { activityOfGraph, type WorkflowGraph } from "@jive-sh/workflow-platform";
import { mountActivity, type ActivityData, type ActivitySelection, type ActivityView } from "@jive-sh/workflow-platform/dashboard/activity.ts";
import { graphDifferences } from "@jive-sh/workflow-platform/dashboard/compare.ts";
import { workflowWords } from "@jive-sh/workflow-platform/dashboard/words.ts";
import { useEffect, useRef, useState } from "react";
import type { DiagramCanvasProps } from "./DiagramCanvas";
import { linkActivityPanning } from "./activityPanning";
import { followActivity } from "./activityRuntime";

interface Child {
  readonly step: string;
  readonly name: string;
}

/** An organization routes child workflows by address. A signed-out review stays inside its published graphs. */
export function ActivityCanvas(props: DiagramCanvasProps) {
  const [trail, setTrail] = useState<readonly Child[]>([]);
  const name = trail.at(-1)?.name ?? props.workflow;
  const graph = props.source.kind === "live" ? props.source.graph : props.source.graphs[name];
  const back = trail.at(-2)?.name ?? props.workflow;
  const other = props.compare?.otherGraphs?.[name];
  const comparison = trail.length === 0 ? props.compare
    : other === undefined || graph === undefined ? undefined
    : props.compare?.side === "current" ? { side: "current" as const, current: graph, proposed: other }
    : { side: "proposed" as const, current: other, proposed: graph };

  return <>
    {trail.length === 0 ? null : <nav aria-label="Workflows shown" style={{ margin: "0 16px" }}>
      <button type="button" onClick={() => setTrail(trail.slice(0, -1))}>Back to {workflowWords(back)}</button>
      {" "}{[props.workflow, ...trail.map(child => child.name)].map(workflowWords).join(" › ")}
      {other === undefined && props.compare?.side === "proposed" ? " · New workflow" : null}
    </nav>}
    {graph === undefined ? <p>Sub-workflow unavailable</p> : <ActivityDiagram {...props} graph={graph} compare={comparison}
      onElement={element => props.onElement(trail.length === 0 ? element : { ...element, subSteps: trail.map(child => child.step) })}
      onNavigate={child => setTrail([...trail, child])} />}
  </>;
}

function ActivityDiagram(props: DiagramCanvasProps & { readonly graph: WorkflowGraph; readonly onNavigate: (child: Child) => void }) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<ActivityView | null>(null);
  const renderedCounts = useRef(props.commentCounts);
  const latest = useRef(props);
  latest.current = props;
  const definition = JSON.stringify(props.graph);
  const comparison = JSON.stringify(props.compare);
  const live = props.source.kind === "live";
  useEffect(() => {
    const element = host.current;
    if (element === null) return;
    const { graph, compare, connection, panGroup, dark } = latest.current;
    const workflow = activityOfGraph(graph);
    const onComment = (selection: ActivitySelection) => latest.current.onElement(selection);
    const onSelect = (selection: ActivitySelection) => {
      const step = graph.steps.find(candidate => selection.key === `step:${candidate.id}`);
      if (step?.workflow === undefined) return onComment(selection);
      if (latest.current.onOpenSubWorkflow !== undefined) latest.current.onOpenSubWorkflow(step.id);
      else latest.current.onNavigate({ step: step.id, name: step.workflow.name });
    };
    const data: ActivityData = {
      workflow, dark, onComment, onSelect,
      ...(compare === undefined ? {} : { compare: { differences: graphDifferences(compare), side: compare.side } }),
    };
    latest.current.onProblem(undefined);
    renderedCounts.current = latest.current.commentCounts;
    const mounted = mountActivity({ ...data, element, commentCounts: renderedCounts.current });
    // Keep the controls in reach on long graphs and allow both axes to pan in a comparison.
    mounted.scroller.style.maxHeight = "640px";
    view.current = mounted;
    const unlink = panGroup === undefined ? undefined : linkActivityPanning({ scroller: mounted.scroller, group: panGroup });
    const client = live ? connection?.open() : undefined;
    const stop = client === undefined ? undefined : followActivity({
      client, workflow: graph.name,
      onSnapshot: runtime => mounted.update({ ...data, runtime, commentCounts: latest.current.commentCounts }),
      onError: () => mounted.update({ ...data, commentCounts: latest.current.commentCounts }),
    });
    return () => {
      stop?.();
      void client?.close();
      unlink?.();
      mounted.destroy();
      view.current = null;
    };
  }, [definition, comparison, live, props.connection?.key, props.dark, props.panGroup]);

  useEffect(() => {
    if (props.commentCounts === renderedCounts.current) return;
    renderedCounts.current = props.commentCounts;
    view.current?.setCommentCounts(props.commentCounts);
  }, [props.commentCounts]);
  return <div ref={host} className="jive-activity" style={{ minWidth: 0, width: "100%" }} />;
}
