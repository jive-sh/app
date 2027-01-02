import { expect, test } from "bun:test";
import { activityFinishedOf, activityRuntimeOf, type ActivityRuntime, type ActivityTask, type ActivityWindow } from "@jive-sh/workflow-platform";
import { finishedReads } from "@jive-sh/workflow-platform/dashboard/activity-finished.ts";
import { Array as Arr, Option } from "effect";
import { ConvexRefusal, ConvexServerFault } from "../convex/errors";
import "../testDoubles/phone";
import type { Timer } from "../timer";
import type { ActivityReadings, ActivityServer } from "./activityRuntime";
import { createSentVisibility } from "./visibility";

/** What an open workflow page asks the organization's server of the workflow's tasks and its history, and how often. */

const { activityAsOf, followActivity } = await import("./activityRuntime");
const { isAppStateShown } = await import("../foreground");

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** Not on a whole minute, as a page is opened. */
const OPENED = Date.UTC(2026, 11, 31, 12, 2, 17, 345);
/** The figures this server doesn't measure, as it sends them: JSON's null. */
const UNMEASURED: Pick<ActivityWindow, "time" | "wait" | "cpu" | "usage"> = JSON.parse('{"time":null,"wait":null,"cpu":null,"usage":null}');

const fault = (kind: ConvexServerFault["kind"], message: string) => new ConvexServerFault({ server: "organization:one", kind, cause: new Error(message) });
/** What a server says that has only `activityRuntime`, on Convex's production deployments and on its others. */
const PRODUCTION_LACKS = fault("serverError", "[Request ID: 0a1b] Server Error");
const DEVELOPMENT_LACKS = fault("functionNotFound", "Could not find public function for 'workflowView:activityNow'");

type Question = "now" | "finished" | "whole";

/**
 * The organization's server as the page reaches it. A window counts what finished in it up to its end, as
 * `summarizeHistory` in @jive-sh/workflow-platform does, and a run starting or finishing sends every followed question a new
 * answer, as Convex does. With an error, the server lacks the questions that came with 8.3.0 and answers them with it.
 */
function playServer(maybeError: Option.Option<Error>) {
  let maybeLacks = maybeError;
  let isReachable = true;
  const finishes = new Array<number>();
  const running = new Array<ActivityTask>();
  /** How often each question was answered, which for `finished` and `whole` is a whole read of the week's history. */
  const reads: Record<Question, number> = { now: 0, finished: 0, whole: 0 };
  type Answer = (report: Pick<ActivityRuntime, "modelGroups">) => void;
  const followed = new Set<{ readonly question: Question; readonly answer: Answer; readonly fail: (error: Error) => void }>();
  const windowAt = (asOf: number, hours: number): ActivityWindow => {
    const completed = finishes.filter((at) => at >= asOf - hours * HOUR && at <= asOf).length;
    return { count: completed, completed, ...UNMEASURED };
  };
  const wholeAt = (asOf: number): ActivityRuntime => ({
    asOf,
    workflow: { running: [...running], queued: [], windows: { 1: windowAt(asOf, 1), 24: windowAt(asOf, 24), 168: windowAt(asOf, 168) } },
    steps: {},
    edges: {},
  });
  const follow = (question: Question, answer: Answer, onError: (error: Error) => unknown) => {
    const one = { question, answer, fail: onError };
    followed.add(one);
    if (isReachable) answer({});
    return () => {
      followed.delete(one);
    };
  };
  const answerAll = () => {
    // An answer can stop another question, which then hears nothing more.
    if (isReachable) for (const one of [...followed]) if (followed.has(one)) one.answer({});
  };
  const server: ActivityServer = {
    followNow: (_args, { onAnswer, onError }) =>
      follow(
        "now",
        (report) => {
          // The diagram's own client puts what failed in words, and the server's error behind it.
          if (Option.isSome(maybeLacks)) {
            onError(new Error("Couldn’t load workflow details.", { cause: maybeLacks.value }));
            return;
          }
          reads.now++;
          onAnswer({ ...report, workflow: { running: [...running], queued: [] }, steps: {}, edges: {} });
        },
        onError,
      ),
    readFinished({ asOf }, { onAnswer, onError }) {
      const end = () => {
        for (const one of [...followed]) if (one.question === "finished") followed.delete(one);
      };
      return follow(
        "finished",
        () => {
          end();
          reads.finished++;
          onAnswer(activityFinishedOf(wholeAt(asOf)));
        },
        (error) => {
          end();
          onError(error);
        },
      );
    },
    followWhole: ({ asOf }, { onAnswer, onError }) =>
      follow(
        "whole",
        (report) => {
          reads.whole++;
          onAnswer({ ...wholeAt(asOf), ...report });
        },
        onError,
      ),
  };
  return {
    server,
    reads,
    follows: () => [...followed].map(({ question }) => question).sort(),
    /** Capture the subscription before it stops, so an answer can arrive after its replacement starts. */
    delivery(modelGroups: NonNullable<ActivityRuntime["modelGroups"]>) {
      const asked = Option.isSome(maybeLacks) ? "whole" : "now";
      const { answer } = Option.getOrThrow(Arr.findFirst([...followed], (one) => one.question === asked));
      return () => answer({ modelGroups });
    },
    finish(at: number) {
      finishes.push(at);
      answerAll();
    },
    start(task: ActivityTask) {
      running.push(task);
      answerAll();
    },
    fail(asked: Question) {
      for (const one of [...followed]) if (one.question === asked) one.fail(new Error("The readings broke"));
    },
    setReachable(reachable: boolean) {
      isReachable = reachable;
      answerAll();
    },
    /** Deploys the server again with the two questions. */
    upgrade() {
      maybeLacks = Option.none();
      answerAll();
    },
  };
}

/** A clock that moves only when the test moves it, with the timers the page and the diagram set on it. */
function playClock(start: number) {
  let now = start;
  const due = new Map<Timer, { readonly at: number; readonly run: () => void }>();
  return {
    now: () => now,
    createTimer(): Timer {
      const timer: Timer = {
        start(run, milliseconds) {
          due.set(timer, { at: now + milliseconds, run });
        },
        stop() {
          due.delete(timer);
        },
      };
      return timer;
    },
    timersSet: () => due.size,
    /** Simulates a delayed callback while only the activity timer is running. */
    wakeLate(milliseconds: number) {
      expect(due.size).toBe(1);
      const [timer, { at, run }] = Option.getOrThrow(Arr.head([...due]));
      now += milliseconds;
      expect(now).toBeGreaterThanOrEqual(at);
      due.delete(timer);
      run();
    },
    /** Moves the clock on, running each timer at the moment it comes due on the way. */
    advance(milliseconds: number) {
      const end = now + milliseconds;
      for (;;) {
        const maybeNext = Arr.head([...due].filter(([, { at }]) => at <= end).sort(([, left], [, right]) => left.at - right.at));
        if (Option.isNone(maybeNext)) break;
        const [timer, { at, run }] = maybeNext.value;
        due.delete(timer);
        now = at;
        run();
      }
      now = end;
    },
  };
}

/** Lets what was read reach the diagram. */
const settle = () => Bun.sleep(0);

function openPage({ isVisible, maybeLacks }: { readonly isVisible: boolean; readonly maybeLacks: Option.Option<Error> }) {
  const clock = playClock(OPENED);
  const server = playServer(maybeLacks);
  const visibility = createSentVisibility(isVisible);
  let maybeGiven = Option.none<ActivityReadings>();
  let timesGiven = 0;
  let isFinishedOpen = false;
  /** The diagram's own timing of its finished figures. Like the app's webview, it can't tell that the app is in the background. */
  const finished = finishedReads({
    read: (asOf) => Option.getOrThrow(Option.flatMap(maybeGiven, ({ maybeReadFinished }) => maybeReadFinished))(asOf),
    onChange: () => {},
    now: clock.now,
    timer: clock.createTimer(),
    visibility: { isVisible: () => true, onChange: () => {} },
    signal: new AbortController().signal,
  });
  const draw = () => finished.show(isFinishedOpen && Option.exists(maybeGiven, ({ maybeReadFinished }) => Option.isSome(maybeReadFinished)));
  const close = followActivity({
    server: server.server,
    workflow: "review",
    onReadings: (readings) => {
      maybeGiven = Option.some(readings);
      timesGiven++;
      draw();
    },
    onError: () => {
      maybeGiven = Option.none();
      draw();
    },
    visibility,
    now: clock.now,
    timer: clock.createTimer(),
  });
  /** What the diagram draws: the given readings, with the figures it read itself where it has a way to. */
  const drawn = () =>
    Option.map(maybeGiven, ({ runtime, maybeReadFinished }) =>
      Option.isNone(maybeReadFinished) ? runtime : activityRuntimeOf({ asOf: runtime.asOf, now: runtime, maybeFinished: finished.latest() }),
    );
  /** How many runs the page shows finished in the last `hours`; none where it says that's unavailable. */
  const finishedIn = (hours: 1 | 24 | 168) => Option.flatMap(drawn(), ({ workflow }) => Option.fromNullOr(workflow.windows[hours].completed));
  /** What was read while `happen` ran. */
  const readsWhile = (happen: () => void) => {
    const { now, finished, whole } = server.reads;
    happen();
    return { now: server.reads.now - now, finished: server.reads.finished - finished, whole: server.reads.whole - whole };
  };
  /** How long the page shows a running task has run, as the dashboard reckons it: its snapshot's `asOf` less the task's `since`. */
  const ranFor = (id: string) => {
    const snapshot = Option.getOrThrow(drawn());
    const running = Option.getOrElse(Option.fromNullOr(snapshot.workflow.running), () => []);
    const task = Option.getOrThrow(Arr.findFirst(running, (one) => one.id === id));
    return snapshot.asOf - task.since;
  };
  const showFinished = (open: boolean) => {
    isFinishedOpen = open;
    draw();
  };
  return { clock, server, visibility, close, drawn, finishedIn, ranFor, readsWhile, showFinished, timesGiven: () => timesGiven };
}
const openOn = (maybeLacks: Option.Option<Error>) => openPage({ isVisible: true, maybeLacks });
/** A page on a server with the two questions, and on one from before them. */
const openNew = () => openOn(Option.none());
const openOld = () => openOn(Option.some(PRODUCTION_LACKS));
const SERVERS = [
  { server: "new", open: openNew },
  { server: "older", open: openOld },
];
const NOTHING = { now: 0, finished: 0, whole: 0 };

test("a busy page that shows what is in progress never reads the history", () => {
  const page = openNew();
  const reads = page.readsWhile(() => {
    for (let finished = 1; finished <= 60; finished++) {
      page.clock.advance(MINUTE);
      page.server.finish(page.clock.now());
    }
  });
  // Once for each change, and once every five minutes.
  expect(reads).toEqual({ now: 60 + 12, finished: 0, whole: 0 });
  expect(page.finishedIn(24)).toEqual(Option.none());
});

test("the finished figures are read once when they are opened and every five minutes, whatever finishes meanwhile", async () => {
  const page = openNew();
  page.server.finish(OPENED);
  expect(page.readsWhile(() => page.showFinished(true))).toEqual({ ...NOTHING, finished: 1 });
  await settle();
  expect(page.finishedIn(24)).toEqual(Option.some(1));
  const reads = page.readsWhile(() => {
    for (let finished = 1; finished <= 60; finished++) {
      page.clock.advance(MINUTE);
      page.server.finish(page.clock.now());
    }
  });
  expect(reads).toEqual({ now: 60 + 12, finished: 12, whole: 0 });
  expect(page.server.follows()).toEqual(["now"]);
  await settle();
  // The last read was at 13:00, when 57 of the hour's 60 had finished.
  expect(page.finishedIn(24)).toEqual(Option.some(1 + 57));
  page.showFinished(false);
  expect(page.readsWhile(() => page.clock.advance(HOUR))).toEqual({ ...NOTHING, now: 12 });
});

test("an app in the background reads nothing for its open finished figures, and reads them once when it is seen again", async () => {
  const page = openNew();
  page.server.finish(OPENED);
  page.showFinished(true);
  await settle();
  const hidden = page.readsWhile(() => {
    page.visibility.set(false);
    for (let tenMinutes = 1; tenMinutes <= 12; tenMinutes++) {
      page.clock.advance(10 * MINUTE);
      page.server.finish(page.clock.now());
    }
  });
  expect(hidden).toEqual(NOTHING);
  expect(page.server.follows()).toEqual([]);
  expect(page.clock.timersSet()).toBe(0);
  // What was on the screen stays there, for Android's list of open apps and for the moment of coming back.
  expect(page.finishedIn(24)).toEqual(Option.some(1));
  expect(page.readsWhile(() => page.visibility.set(true))).toEqual({ now: 1, finished: 1, whole: 0 });
  await settle();
  expect(page.finishedIn(24)).toEqual(Option.some(1 + 12));
  expect(page.readsWhile(() => page.clock.advance(HOUR))).toEqual({ now: 12, finished: 12, whole: 0 });
});

test("finished figures that were waiting when the page was hidden aren't read until it is seen again", async () => {
  const page = openNew();
  page.server.setReachable(false);
  page.showFinished(true);
  expect(page.server.follows()).toEqual(["finished", "now"]);
  page.visibility.set(false);
  expect(page.server.follows()).toEqual([]);
  expect(page.readsWhile(() => page.server.setReachable(true))).toEqual(NOTHING);
  expect(page.readsWhile(() => page.visibility.set(true))).toEqual({ now: 1, finished: 1, whole: 0 });
  await settle();
  expect(page.finishedIn(24)).toEqual(Option.some(0));
});

test("finished figures asked for during an outage arrive as soon as it is over", async () => {
  const page = openNew();
  page.server.setReachable(false);
  page.showFinished(true);
  await settle();
  expect(page.finishedIn(24)).toEqual(Option.none());
  page.server.setReachable(true);
  await settle();
  expect(page.finishedIn(24)).toEqual(Option.some(0));
});

test("a failed read of the finished figures takes the old ones away, leaves the tasks, and is tried again at the next mark", async () => {
  const page = openNew();
  page.server.finish(OPENED);
  page.server.start({ id: "judging", title: "Judge the reply", since: OPENED });
  page.showFinished(true);
  await settle();
  expect(page.finishedIn(24)).toEqual(Option.some(1));
  page.server.setReachable(false);
  page.clock.advance(activityAsOf(OPENED) - OPENED);
  await settle();
  // Nothing has failed yet, so the last figures stay while the server is out of reach.
  expect(page.finishedIn(24)).toEqual(Option.some(1));
  page.server.fail("finished");
  await settle();
  expect(page.finishedIn(24)).toEqual(Option.none());
  expect(page.ranFor("judging")).toBeGreaterThan(0);
  page.server.setReachable(true);
  page.clock.advance(5 * MINUTE);
  await settle();
  expect(page.finishedIn(24)).toEqual(Option.some(1));
});

test.each([
  { says: "only Server Error, as in production", error: PRODUCTION_LACKS },
  { says: "that it has no such function", error: DEVELOPMENT_LACKS },
])("a server without the two questions that says $says is read the older way", async ({ error }) => {
  const page = openOn(Option.some(error));
  expect(page.server.reads).toEqual({ now: 0, finished: 0, whole: 1 });
  page.server.finish(OPENED);
  page.showFinished(true);
  await settle();
  expect(page.server.reads).toEqual({ now: 0, finished: 0, whole: 2 });
  expect(page.finishedIn(24)).toEqual(Option.some(1));
});

test("a refusal isn't taken for a missing question: it shows nothing and asks for nothing else", () => {
  const page = openOn(Option.some(new ConvexRefusal({ server: "organization:one", data: "Not a member", cause: "refused" })));
  expect(page.server.reads).toEqual(NOTHING);
  expect(page.server.follows()).toEqual(["now"]);
  expect(page.drawn()).toEqual(Option.none());
});

test("a server that gains the two questions while a page is open is read the cheaper way from then on", () => {
  const page = openOld();
  expect(page.server.follows()).toEqual(["now", "whole"]);
  page.server.upgrade();
  expect(page.server.follows()).toEqual(["now"]);
  expect(page.readsWhile(() => page.server.finish(page.clock.now()))).toEqual({ ...NOTHING, now: 1 });
});

test.each([
  { server: "new", open: openNew, reads: { now: 12, finished: 0, whole: 0 } },
  { server: "older", open: openOld, reads: { now: 0, finished: 0, whole: 12 } },
])("an idle page on the $server server asks 12 times an hour", ({ open, reads }) => {
  const page = open();
  const givenBefore = page.timesGiven();
  // The page still refreshes at each five-minute mark even when there are no worker deadlines.
  expect(page.readsWhile(() => page.clock.advance(HOUR))).toEqual(reads);
  // Every 30 seconds it shows the last answer again with the time moved on, which asks the server for nothing.
  expect(page.timesGiven() - givenBefore).toBe(120);
});

test("a busy page on an older server asks again for each change and 12 more times an hour, and shows each finish at once", () => {
  const page = openOld();
  const reads = page.readsWhile(() => {
    for (let finished = 1; finished <= 60; finished++) {
      page.clock.advance(MINUTE);
      page.server.finish(page.clock.now());
      expect(page.finishedIn(24)).toEqual(Option.some(finished));
    }
  });
  expect(reads).toEqual({ ...NOTHING, whole: 60 + 12 });
});

test("finished work leaves an older server's last hour between 55 and 60 minutes after it finished, and stays in the last day", () => {
  const page = openOld();
  page.server.finish(OPENED);
  expect(page.finishedIn(1)).toEqual(Option.some(1));
  page.clock.advance(HOUR - 5 * MINUTE - 1);
  expect(page.finishedIn(1)).toEqual(Option.some(1));
  page.clock.advance(5 * MINUTE + 1);
  expect(page.finishedIn(1)).toEqual(Option.some(0));
  expect(page.finishedIn(24)).toEqual(Option.some(1));
});

test("a hidden page on an older server asks for nothing, and once it is seen again asks once and shows what is current", () => {
  const page = openOld();
  page.server.finish(OPENED);
  page.clock.advance(10 * MINUTE);
  const hidden = page.readsWhile(() => {
    page.visibility.set(false);
    page.clock.advance(40 * MINUTE);
    page.server.finish(page.clock.now());
    page.clock.advance(20 * MINUTE);
  });
  expect(hidden).toEqual(NOTHING);
  expect(page.server.follows()).toEqual([]);
  expect(page.clock.timersSet()).toBe(0);
  expect(page.readsWhile(() => page.visibility.set(true))).toEqual({ ...NOTHING, whole: 1 });
  // The first run finished 70 minutes ago and left the last hour while the page was hidden. The second finished 20 minutes ago.
  expect(page.finishedIn(1)).toEqual(Option.some(1));
  expect(page.finishedIn(24)).toEqual(Option.some(2));
  expect(page.readsWhile(() => page.clock.advance(HOUR))).toEqual({ ...NOTHING, whole: 12 });
});

test("a page opened hidden asks for nothing until it is seen", () => {
  const page = openPage({ isVisible: false, maybeLacks: Option.none() });
  page.clock.advance(30 * MINUTE);
  expect(page.server.reads).toEqual(NOTHING);
  page.visibility.set(true);
  expect(page.server.reads).toEqual({ ...NOTHING, now: 1 });
});

test.each(SERVERS)("a closed page on the $server server follows nothing and asks for nothing, even when it is seen again", ({ open }) => {
  const page = open();
  page.close();
  const reads = page.readsWhile(() => {
    page.clock.advance(HOUR);
    page.visibility.set(false);
    page.visibility.set(true);
  });
  expect(reads).toEqual(NOTHING);
  expect(page.server.follows()).toEqual([]);
  expect(page.clock.timersSet()).toBe(0);
});

test.each([0, 1, 2, 3, 4, 5, 6, 7, 8, 9].flatMap((ticks) => SERVERS.map((one) => ({ ticks, ...one }))))(
  "a task running for 1 minute reads 1 minute $ticks half-minutes into a step on the $server server, and never more than it has run",
  ({ ticks, open }) => {
    const page = open();
    const at = activityAsOf(OPENED) + ticks * 30_000;
    page.clock.advance(at - MINUTE - OPENED);
    page.server.start({ id: "judging", title: "Judge the reply", since: page.clock.now() });
    expect(page.ranFor("judging")).toBe(0);
    page.clock.advance(MINUTE);
    expect(page.ranFor("judging")).toBe(MINUTE);
    // Between half-minutes it reads what it read at the last one: up to 30 seconds low, as today, never high.
    page.clock.advance(30_000 - 1);
    expect(page.ranFor("judging")).toBe(MINUTE);
  },
);

test.each([
  { server: "new", open: openNew, asked: "now" },
  { server: "older", open: openOld, asked: "whole" },
] as const)("after a failed read the page on the $server server shows nothing old until the server answers again", ({ open, asked }) => {
  const page = open();
  page.server.fail(asked);
  expect(page.drawn()).toEqual(Option.none());
  page.clock.advance(activityAsOf(OPENED) - OPENED - 1);
  expect(page.drawn()).toEqual(Option.none());
  page.clock.advance(1);
  expect(Option.isSome(page.drawn())).toBe(true);
});

const installed = { name: "claude", icon: "anthropic", connector: "Installed", subscription: { id: 2, plan: "Pro" }, windows: [] };
const worker = ({ reportExpiresAt, id }: { readonly reportExpiresAt: number; readonly id: number }) => ({
  name: "claude",
  icon: "anthropic",
  connector: "Worker",
  subscription: { id, plan: "Max" },
  windows: [{ window: "5-hour", remainingPercent: 73, resetsAt: OPENED + HOUR }],
  reportExpiresAt,
});
const unavailable = { name: "claude", icon: "" };
const group = (reportExpiresAt: number) => ({ writers: { active: 0, choices: [worker({ reportExpiresAt, id: 0 })] } });
const expired = { writers: { active: -1, choices: [unavailable] } };
const latestGroups = (page: ReturnType<typeof openPage>) => Option.getOrThrow(Option.fromUndefinedOr(Option.getOrThrow(page.drawn()).modelGroups));

test.each(SERVERS)("on the $server server, each worker expires at its own deadline without a history read or choosing a fallback", ({ open }) => {
  const page = open();
  const first = worker({ reportExpiresAt: OPENED + 1234, id: 0 });
  const second = worker({ reportExpiresAt: OPENED + MINUTE, id: 1 });
  const report = { writers: { active: 1, choices: [first, second, installed] } };
  page.server.delivery(report)();
  const reads = page.readsWhile(() => {
    page.clock.advance(1233);
    expect(latestGroups(page)).toEqual(report);
    page.clock.advance(1);
    expect(latestGroups(page)).toEqual({ writers: { active: 1, choices: [unavailable, second, installed] } });
    page.clock.advance(MINUTE - 1234);
    expect(latestGroups(page)).toEqual({ writers: { active: -1, choices: [unavailable, unavailable, installed] } });
  });
  expect(reads).toEqual(NOTHING);
  expect(report.writers.choices).toEqual([first, second, installed]);
});

test.each(SERVERS)("on the $server server, an expired reading cannot change a server decision that no model is eligible", ({ open }) => {
  const page = open();
  const none: Pick<NonNullable<ActivityRuntime["modelGroups"]>[string], "active"> = JSON.parse('{"active":null}');
  page.server.delivery({ writers: { ...none, choices: [worker({ reportExpiresAt: OPENED + 1, id: 0 })] } })();
  page.clock.advance(1);
  expect(latestGroups(page)).toEqual({ writers: { ...none, choices: [unavailable] } });
});

test.each(SERVERS)("on the $server server, a newer report moves the deadline and a late wake removes expired readings immediately", ({ open }) => {
  const page = open();
  page.server.delivery(group(OPENED + 1000))();
  const refreshed = group(OPENED + MINUTE);
  page.server.delivery(refreshed)();
  page.clock.advance(1000);
  expect(latestGroups(page)).toEqual(refreshed);
  page.clock.wakeLate(MINUTE);
  expect(latestGroups(page)).toEqual(expired);
  page.server.delivery(refreshed)();
  expect(latestGroups(page)).toEqual(expired);
});

test.each(
  SERVERS.flatMap((one) => [
    { ...one, hidden: false },
    { ...one, hidden: true },
  ]),
)("the $server server's previous answer expires while the next is pending (hidden $hidden)", ({ open, hidden }) => {
  const page = open();
  const end = activityAsOf(OPENED);
  const current = group(end + 1);
  page.server.delivery(current)();
  const late = page.server.delivery(group(end + 5000));
  page.server.setReachable(false);
  if (hidden) page.visibility.set(false);
  page.clock.advance(end - OPENED);
  if (hidden) expect(page.clock.timersSet()).toBe(0);
  expect(latestGroups(page)).toEqual(current);
  page.clock.advance(1);
  if (hidden) page.visibility.set(true);
  expect(latestGroups(page)).toEqual(expired);
  late();
  expect(latestGroups(page)).toEqual(expired);
  page.server.setReachable(true);
  const replacement = group(end + MINUTE);
  page.server.delivery(replacement)();
  expect(latestGroups(page)).toEqual(replacement);
});

const APP_STATES: Array<{ readonly name: string; readonly maybeState: Option.Option<string>; readonly follows: ReadonlyArray<Question> }> = [
  { name: "active", maybeState: Option.some("active"), follows: ["now"] },
  { name: "inactive", maybeState: Option.some("inactive"), follows: ["now"] },
  { name: "unknown", maybeState: Option.some("unknown"), follows: ["now"] },
  { name: "not known yet", maybeState: Option.none(), follows: ["now"] },
  { name: "background", maybeState: Option.some("background"), follows: [] },
];

test.each(APP_STATES)("an app that is $name follows: $follows", ({ maybeState, follows }) => {
  const page = openPage({ isVisible: isAppStateShown(maybeState), maybeLacks: Option.none() });
  expect(page.server.follows()).toEqual([...follows]);
});

test("an app passing through inactive keeps following without asking again, and stops in the background", () => {
  const page = openPage({ isVisible: isAppStateShown(Option.some("active")), maybeLacks: Option.none() });
  expect(page.readsWhile(() => page.visibility.set(isAppStateShown(Option.some("inactive"))))).toEqual(NOTHING);
  expect(page.server.follows()).toEqual(["now"]);
  page.visibility.set(isAppStateShown(Option.some("background")));
  expect(page.server.follows()).toEqual([]);
});
