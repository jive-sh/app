import type { ActivityRuntime } from "@jive-sh/workflow-platform";
import type { DiagramClient } from "../convex/diagramClient";
import { makeFunctionReference } from "../convex/functions";
import { WORKFLOW_VIEW_QUERIES } from "../organizationWorkflowView";

const runtime = makeFunctionReference<"query", { workflow: string; asOf: number }, ActivityRuntime>(WORKFLOW_VIEW_QUERIES.activityRuntime);

/** Convex invalidates on writes. Move the time boundary too, so idle workflows age out of each window. */
export function followActivity(input: {
  readonly client: DiagramClient;
  readonly workflow: string;
  readonly onSnapshot: (snapshot: ActivityRuntime) => void;
  readonly onError: () => void;
}) {
  const subscribe = () => input.client.onUpdate(runtime, { workflow: input.workflow, asOf: Date.now() }, input.onSnapshot, input.onError);
  let stop = subscribe();
  const refresh = setInterval(() => {
    stop();
    stop = subscribe();
  }, 30_000);
  return () => {
    clearInterval(refresh);
    stop();
  };
}
