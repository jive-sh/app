import { activityOfGraph, finishedActivityRuntime } from "@jive-sh/workflow-platform";
import { ACTIVITY_DEFAULTS, ACTIVITY_VIEW_DEFAULTS, mountActivity, type ActivityData, type ActivityView } from "@jive-sh/workflow-platform/dashboard/index.ts";
import { Option } from "effect";
import { today } from "../../src/reviews/skillRefinement";
import "./inPage";
import { memberModels, withAgentModels } from "./workflowModels";

/** Mounts the published renderer by itself, so a test can choose when each live snapshot arrives. */
declare global {
  interface Window {
    showRunning(count: number): void;
    swapAccounts(): void;
    showSkillWriters(): void;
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
const snapshot = (running: number, modelGroups = memberModels(graph)) =>
  finishedActivityRuntime(
    {
      workflow,
      asOf,
      modelGroups,
      queued: [],
      attempts: [],
      completions: [],
      running: Array.from({ length: running }, (_, index) => ({ id: "task-" + index, step: "judge", title: "Task " + index, since: asOf - 1000 })),
    },
    { localCounts: "available" },
  );

const opened: string[] = [];
/** What the diagram shows now. An update replaces all of it, the comments too. */
let shown: ActivityData = {
  ...ACTIVITY_DEFAULTS,
  workflow,
  theme: "dark",
  maybeRuntime: Option.some(snapshot(1)),
  maybeOnComment: Option.some(({ key }) => {
    opened.push(key);
  }),
};
const view: ActivityView = mountActivity({ ...ACTIVITY_VIEW_DEFAULTS, ...shown, element: window.inPage.pick(HTMLElement, "main") });
Object.assign(window, {
  opened,
  showRunning: (count: number) => {
    shown = { ...shown, maybeRuntime: Option.some(snapshot(count)) };
    view.update(shown);
  },
  showSkillWriters: () => {
    const writers = withAgentModels(today, "skill-writers");
    const workflow = activityOfGraph(writers);
    const runtime = finishedActivityRuntime(
      { workflow, asOf, modelGroups: memberModels(writers), queued: [], attempts: [], completions: [], running: [] },
      { localCounts: "available" },
    );
    shown = { ...shown, workflow, maybeRuntime: Option.some(runtime) };
    view.update(shown);
  },
  swapAccounts: () => {
    const reordered = memberModels(withAgentModels(today, "backup-first"));
    shown = { ...shown, maybeRuntime: Option.some(snapshot(1, reordered)) };
    view.update(shown);
  },
  showComments: (count: number) => {
    shown = { ...shown, commentCounts: new Map([["step:judge", count]]) };
    view.setCommentCounts(shown.commentCounts);
  },
});
