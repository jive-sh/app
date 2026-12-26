import { activityOfGraph, activityRuntime } from "@jive-sh/workflow-platform";
import { mountActivity, type ActivityView } from "@jive-sh/workflow-platform/dashboard/index.ts";
import { today } from "../../src/reviews/skillRefinement";
import "./inPage";
import { memberModels, withAgentModels } from "./workflowModels";

/** Mounts the published renderer by itself, so a test can choose when each live snapshot arrives. */
declare global {
  interface Window {
    showRunning(count: number): void;
    showComments(count: number): void;
    readonly opened: string[];
  }
}

const graph = withAgentModels({
  ...today,
  steps: today.steps.map((step) =>
    step.id !== "judge"
      ? step
      : {
          ...step,
          activity: { title: "Judge", description: "", effects: [{ op: "action" as const, resource: "worker", name: "archiveResult" }] },
        },
  ),
});
const workflow = activityOfGraph(graph);
const asOf = Date.now();
const snapshot = (running: number) =>
  activityRuntime(
    {
      workflow,
      asOf,
      modelGroups: memberModels(graph),
      queued: [],
      attempts: [],
      completions: [],
      running: Array.from({ length: running }, (_, index) => ({ id: "task-" + index, step: "judge", title: "Task " + index, since: asOf - 1000 })),
    },
    { metrics: "finished" },
  );

const opened: string[] = [];
const onComment = ({ key }: { readonly key: string }) => {
  opened.push(key);
};
const view: ActivityView = mountActivity({ element: window.inPage.pick(HTMLElement, "main"), workflow, dark: true, runtime: snapshot(1), onComment });
Object.assign(window, {
  opened,
  showRunning: (count: number) => view.update({ workflow, dark: true, runtime: snapshot(count), onComment }),
  showComments: (count: number) => view.setCommentCounts(new Map([["step:judge", count]])),
});
