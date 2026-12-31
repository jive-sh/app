import type { ActivityRuntime } from "@jive-sh/workflow-platform";
import { Option } from "effect";
import { makeFunctionReference } from "../convex/functions";
import { WORKFLOW_VIEW_QUERIES } from "../organizationWorkflowView";
import type { Timer } from "../timer";
import type { PageVisibility } from "./visibility";

const runtime = makeFunctionReference<"query", { workflow: string; asOf: number }, ActivityRuntime>(WORKFLOW_VIEW_QUERIES.activityRuntime);

/** What the measurements are followed on: the diagram's Convex client, whose answer to the call returns what stops it. */
export interface ActivityClient {
  readonly onUpdate: (
    query: typeof runtime,
    args: { readonly workflow: string; readonly asOf: number },
    onSnapshot: (snapshot: ActivityRuntime) => unknown,
    onError: (error: Error) => unknown,
  ) => () => void;
}

/**
 * How often the page asks again with a later end for its windows. Each question with a new end is a whole read of the
 * workflow's history; a question already followed is read again only when something it read changes.
 */
export const ACTIVITY_STEP_MS = 5 * 60_000;

/**
 * The end of the step that `now` falls in, which the page asks with until that step is over. The server leaves out
 * whatever finished after it, so it is never in the past: new finishes show at once, and each window ends up to one step
 * after now, so finished work leaves a window up to one step early.
 */
export const activityAsOf = (now: number): number => (Math.floor(now / ACTIVITY_STEP_MS) + 1) * ACTIVITY_STEP_MS;

/**
 * How often the page shows the last answer again with the time moved on, without asking the server, so running and
 * waiting times keep counting on an idle workflow. A step is a whole number of these, so a new step falls on one.
 */
export const ACTIVITY_TICK_MS = 30_000;

/**
 * Follows the workflow's measurements while the page can be seen. Convex sends a new answer whenever something the
 * question read changes; the end of the windows moves on once a step, so an idle workflow's finished work ages out of
 * them. A page that can't be seen asks for nothing, and one that can be seen again asks at once.
 *
 * The question's end is in the future, but the dashboard reads a snapshot's `asOf` only as the time each live task has
 * been running or waiting until. So each answer is shown as of the moment it arrived, and again as of each tick.
 */
export function followActivity(input: {
  readonly client: ActivityClient;
  readonly workflow: string;
  readonly onSnapshot: (snapshot: ActivityRuntime) => void;
  readonly onError: () => void;
  readonly visibility: PageVisibility;
  readonly now: () => number;
  readonly timer: Timer;
}) {
  const { client, workflow, onSnapshot, onError, visibility, now, timer } = input;
  let maybeFollowing = Option.none<{ readonly asOf: number; readonly stop: () => void }>();
  /** The last answer to the question followed now; none before it answers and after it fails. */
  let maybeLatest = Option.none<ActivityRuntime>();
  const showNow = (snapshot: ActivityRuntime) => onSnapshot({ ...snapshot, asOf: now() });
  const stopFollowing = () => {
    timer.stop();
    if (Option.isSome(maybeFollowing)) maybeFollowing.value.stop();
    maybeFollowing = Option.none();
    maybeLatest = Option.none();
  };
  const tick = () => {
    const asOf = activityAsOf(now());
    if (Option.exists(maybeFollowing, (following) => following.asOf === asOf)) {
      if (Option.isSome(maybeLatest)) showNow(maybeLatest.value);
    } else {
      stopFollowing();
      const stop = client.onUpdate(
        runtime,
        { workflow, asOf },
        (snapshot) => {
          maybeLatest = Option.some(snapshot);
          showNow(snapshot);
        },
        () => {
          maybeLatest = Option.none();
          onError();
        },
      );
      maybeFollowing = Option.some({ asOf, stop });
    }
    timer.start(tick, (Math.floor(now() / ACTIVITY_TICK_MS) + 1) * ACTIVITY_TICK_MS - now());
  };
  const onVisibility = () => {
    if (!visibility.isVisible()) return stopFollowing();
    if (Option.isNone(maybeFollowing)) tick();
  };
  const stopListening = visibility.onChange(onVisibility);
  onVisibility();
  return () => {
    stopListening();
    stopFollowing();
  };
}
