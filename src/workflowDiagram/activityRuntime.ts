import { activityRuntimeOf, type ActivityFinished, type ActivityNow, type ActivityRuntime } from "@jive-sh/workflow-platform";
import { Option, Record } from "effect";
import type { DiagramClient } from "../convex/diagramClient";
import { mayLackFunction } from "../convex/errors";
import { makeFunctionReference } from "../convex/functions";
import { WORKFLOW_VIEW_QUERIES } from "../organizationWorkflowView";
import type { Timer } from "../timer";
import type { PageVisibility } from "./visibility";

const activityNow = makeFunctionReference<"query", { workflow: string }, ActivityNow>(WORKFLOW_VIEW_QUERIES.activityNow);
const activityFinished = makeFunctionReference<"query", { workflow: string; asOf: number }, ActivityFinished>(WORKFLOW_VIEW_QUERIES.activityFinished);
const activityRuntime = makeFunctionReference<"query", { workflow: string; asOf: number }, ActivityRuntime>(WORKFLOW_VIEW_QUERIES.activityRuntime);

interface Hear<Answer> {
  readonly onAnswer: (answer: Answer) => unknown;
  /** Its `cause` is the server's own error. */
  readonly onError: (error: Error) => unknown;
}
interface Windows {
  readonly workflow: string;
  /** Where the windows of the finished figures end. */
  readonly asOf: number;
}

/** The organization's server, as the diagram asks it about a workflow's tasks. Each call returns what stops it. */
export interface ActivityServer {
  /** Follows the tasks that wait and run now, which costs the same however much history there is. */
  readonly followNow: (args: { readonly workflow: string }, hear: Hear<ActivityNow>) => () => void;
  /** Reads the figures of the tasks that finished in the last week, once. Followed, each task that finishes would read the week again. */
  readonly readFinished: (args: Windows, hear: Hear<ActivityFinished>) => () => void;
  /** Follows both in one answer, which is all a server on workflow-platform before 8.3.0 has. */
  readonly followWhole: (args: Windows, hear: Hear<ActivityRuntime>) => () => void;
}

export const activityServerOf = (client: DiagramClient): ActivityServer => ({
  followNow: (args, { onAnswer, onError }) => client.onReply({ query: activityNow, args, once: false }, onAnswer, onError),
  readFinished: (args, { onAnswer, onError }) => client.onReply({ query: activityFinished, args, once: true }, onAnswer, onError),
  followWhole: (args, { onAnswer, onError }) => client.onUpdate(activityRuntime, args, onAnswer, onError),
});

/** What the diagram is given to show. */
export interface ActivityReadings {
  readonly runtime: ActivityRuntime;
  /** How the diagram reads the finished figures when it shows them. None when `runtime` holds them already. */
  readonly maybeReadFinished: Option.Option<(asOf: number) => Promise<ActivityFinished>>;
}

/**
 * How often the page renews its subscription, moves older servers' windows forward and retries failed reads.
 * Worker readings expire locally, even when the next answer has not arrived.
 */
export const ACTIVITY_STEP_MS = 5 * 60_000;

/**
 * The end of the step that `now` falls in, which the page asks an older server with until that step is over. The server
 * leaves out whatever finished after it, so it is never in the past: new finishes show at once, and each window ends up to
 * one step after now, so finished work leaves a window up to one step early.
 */
export const activityAsOf = (now: number): number => (Math.floor(now / ACTIVITY_STEP_MS) + 1) * ACTIVITY_STEP_MS;

/**
 * How often the page shows the last answer again with the time moved on, without asking the server, so running and
 * waiting times keep counting on an idle workflow. A step is a whole number of these, so a new step falls on one.
 */
export const ACTIVITY_TICK_MS = 30_000;

/** The dashboard treats an out-of-range index as unknown. Only the server can say no model is eligible. */
const UNKNOWN_ACTIVE = -1;

/** Time can remove a reading. Only the server can choose a replacement. */
function readingsAt(snapshot: ActivityRuntime, at: number) {
  let next = (Math.floor(at / ACTIVITY_TICK_MS) + 1) * ACTIVITY_TICK_MS;
  const maybeGroups = Option.fromUndefinedOr(snapshot.modelGroups);
  if (Option.isNone(maybeGroups)) return { current: snapshot, next };
  let changed = false;
  const modelGroups = Record.map(maybeGroups.value, (group) => {
    const maybeActive = Option.fromNullOr(group.active);
    let expiredActive = false;
    const choices = group.choices.map((choice, index) => {
      const maybeDeadline = Option.fromUndefinedOr(choice.reportExpiresAt);
      if (Option.isNone(maybeDeadline)) return choice;
      const deadline = maybeDeadline.value;
      if (Number.isSafeInteger(deadline) && deadline > at) {
        next = Math.min(next, deadline);
        return choice;
      }
      changed = true;
      if (Option.contains(maybeActive, index)) expiredActive = true;
      return { name: choice.name, icon: "" };
    });
    return expiredActive ? { ...group, choices, active: UNKNOWN_ACTIVE } : { ...group, choices };
  });
  return { current: changed ? { ...snapshot, modelGroups } : snapshot, next };
}

/**
 * The finished figures, read each time the diagram asks. A new question replaces one that is still waiting for its answer.
 * The diagram asks once for each end, so a question the page drops while it is hidden is kept to be asked again.
 */
function finishedFigures(ask: (asOf: number, hear: Hear<ActivityFinished>) => () => void) {
  /** The last answer, none after a read that failed. */
  let maybeLatest = Option.none<ActivityFinished>();
  let maybeWaiting = Option.none<{ readonly asOf: number; readonly hear: Hear<ActivityFinished> }>();
  let maybeStop = Option.none<() => void>();
  const pause = () => {
    if (Option.isSome(maybeStop)) maybeStop.value();
    maybeStop = Option.none();
  };
  const resume = () => {
    if (Option.isNone(maybeWaiting) || Option.isSome(maybeStop)) return;
    const { asOf, hear } = maybeWaiting.value;
    maybeStop = Option.some(ask(asOf, hear));
  };
  const settle = (maybeAnswer: Option.Option<ActivityFinished>) => {
    maybeWaiting = Option.none();
    maybeLatest = maybeAnswer;
  };
  const read = (asOf: number) =>
    new Promise<ActivityFinished>((resolve, reject) => {
      pause();
      maybeWaiting = Option.some({
        asOf,
        hear: {
          onAnswer: (answer) => {
            settle(Option.some(answer));
            resolve(answer);
          },
          onError: (error) => {
            settle(Option.none());
            reject(error);
          },
        },
      });
      resume();
    });
  return { read, pause, resume, latest: () => maybeLatest };
}

/**
 * Follows the workflow's tasks while the page can be seen, and lets the diagram read the finished figures when it shows
 * them. Where the server may lack those two questions, it follows the one older answer that holds both, and goes back once
 * the server answers the newer one. A page that can't be seen asks for nothing, and one that can be seen again asks at once.
 *
 * The dashboard reads a snapshot's `asOf` only as the time each live task has been running or waiting until. So each answer
 * is shown as of the moment it arrived, and again as of each tick.
 */
export function followActivity(input: {
  readonly server: ActivityServer;
  readonly workflow: string;
  readonly onReadings: (readings: ActivityReadings) => void;
  readonly onError: () => void;
  readonly visibility: PageVisibility;
  readonly now: () => number;
  readonly timer: Timer;
}) {
  const { server, workflow, onReadings, onError, visibility, now, timer } = input;
  const finished = finishedFigures((asOf, hear) => server.readFinished({ workflow, asOf }, hear));
  let maybeFollowing = Option.none<{ readonly asOf: number; readonly stop: () => void }>();
  /** Keep the drawn answer until its replacement arrives. Its worker deadlines still apply while we wait. */
  let maybeLatest = Option.none<ActivityReadings>();
  let answered = false;
  const redraw = (at: number): void => {
    if (Option.isNone(maybeLatest)) {
      timer.start(tick, ACTIVITY_TICK_MS - (at % ACTIVITY_TICK_MS));
      return;
    }
    const previous = maybeLatest.value;
    const { current, next } = readingsAt(previous.runtime, at);
    timer.start(tick, Math.max(0, next - now()));
    if (!answered && current === previous.runtime) return;
    const readings = { ...previous, runtime: { ...current, asOf: at } };
    maybeLatest = Option.some(readings);
    onReadings(readings);
  };
  const show = (readings: ActivityReadings) => {
    answered = true;
    maybeLatest = Option.some(readings);
    redraw(now());
  };
  const showNow = (tasks: ActivityNow) => {
    show({ runtime: activityRuntimeOf({ asOf: now(), now: tasks, maybeFinished: Option.none() }), maybeReadFinished: Option.some(finished.read) });
    finished.resume();
  };
  const fail = () => {
    maybeLatest = Option.none();
    answered = false;
    onError();
  };
  const follow = (asOf: number) => {
    let stopped = false;
    let maybeStopWhole = Option.none<() => void>();
    const stopWhole = () => {
      if (Option.isSome(maybeStopWhole)) maybeStopWhole.value();
      maybeStopWhole = Option.none();
    };
    const stopNow = server.followNow(
      { workflow },
      {
        onAnswer: (tasks) => {
          if (stopped) return;
          stopWhole();
          showNow(tasks);
        },
        onError: (error) => {
          if (stopped) return;
          if (!mayLackFunction(error.cause)) {
            stopWhole();
            fail();
          } else if (Option.isNone(maybeStopWhole)) {
            let listening = true;
            const stop = server.followWhole(
              { workflow, asOf },
              {
                onAnswer: (runtime) => {
                  if (listening) show({ runtime, maybeReadFinished: Option.none() });
                },
                onError: () => {
                  if (listening) fail();
                },
              },
            );
            maybeStopWhole = Option.some(() => {
              listening = false;
              stop();
            });
          }
        },
      },
    );
    return () => {
      stopped = true;
      stopNow();
      stopWhole();
    };
  };
  const stopFollowing = () => {
    timer.stop();
    if (Option.isSome(maybeFollowing)) maybeFollowing.value.stop();
    maybeFollowing = Option.none();
    answered = false;
  };
  const tick = (): void => {
    const at = now();
    const asOf = activityAsOf(at);
    if (Option.exists(maybeFollowing, (following) => following.asOf === asOf)) return redraw(at);
    stopFollowing();
    redraw(at);
    maybeFollowing = Option.some({ asOf, stop: follow(asOf) });
  };
  /**
   * The diagram reads the finished figures on a timer of its own, and in the app's webview it can't tell that the app is in
   * the background. So a hidden page gives it the same figures with no way to read them, which also makes it read again as
   * soon as it has the way back.
   */
  const rest = () => {
    finished.pause();
    if (Option.isNone(maybeLatest) || Option.isNone(maybeLatest.value.maybeReadFinished)) return;
    const asOf = now();
    const { current } = readingsAt(maybeLatest.value.runtime, asOf);
    const runtime = activityRuntimeOf({ asOf, now: current, maybeFinished: finished.latest() });
    const resting: ActivityReadings = { runtime, maybeReadFinished: Option.none() };
    maybeLatest = Option.some(resting);
    onReadings(resting);
  };
  const onVisibility = () => {
    if (!visibility.isVisible()) {
      stopFollowing();
      return rest();
    }
    if (Option.isNone(maybeFollowing)) tick();
  };
  const stopListening = visibility.onChange(onVisibility);
  onVisibility();
  return () => {
    stopListening();
    stopFollowing();
    finished.pause();
  };
}
