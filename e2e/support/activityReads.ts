import { activityFinishedOf, type ActivityLive, type ActivityMeasurements, type ActivityNow, type ActivityRuntime } from "@jive-sh/workflow-platform";
import { Option, Record, Struct } from "effect";
import { LACKS_IN_PRODUCTION } from "./playServers";

/** What an organization's server answers the diagram's reads of a workflow's tasks and history, each from the whole of it. */

const liveOf = (place: ActivityMeasurements): ActivityLive => Struct.omit(place, ["windows"]);

/** What `workflowView:activityNow` answers: the tasks alone, without their history. */
export const activityNowOf = (whole: ActivityRuntime): ActivityNow => ({
  ...Option.match(Option.fromUndefinedOr(whole.modelGroups), { onNone: () => ({}), onSome: (modelGroups) => ({ modelGroups }) }),
  workflow: liveOf(whole.workflow),
  steps: Record.map(whole.steps, liveOf),
  edges: Record.map(whole.edges, liveOf),
});

/**
 * The answer of a server that has the two newer reads (`isSplit`), or of one from before workflow-platform 8.3.0, which has
 * only `workflowView:activityRuntime`. The newer one plays without that older read, so a page that still makes it shows nothing.
 */
export function answerActivity({ name, isSplit, whole }: { readonly name: string; readonly isSplit: boolean; readonly whole: ActivityRuntime }): unknown {
  const isNewerRead = name !== "workflowView:activityRuntime";
  if (isNewerRead !== isSplit) return LACKS_IN_PRODUCTION;
  if (!isNewerRead) return whole;
  return name === "workflowView:activityNow" ? activityNowOf(whole) : activityFinishedOf(whole);
}
