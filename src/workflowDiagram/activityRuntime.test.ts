import { expect, test } from "bun:test";
import type { ActivityRuntime, ActivityTask, ActivityWindow } from "@jive-sh/workflow-platform";
import { Array as Arr, Option } from "effect";
import "../testDoubles/phone";
import type { Timer } from "../timer";
import type { ActivityClient } from "./activityRuntime";
import { createSentVisibility } from "./visibility";

/** How often an open workflow page asks the organization's server for the workflow's whole activity history. */

const { activityAsOf, followActivity } = await import("./activityRuntime");
const { isAppStateShown } = await import("../foreground");

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** Not on a whole minute, as a page is opened. */
const OPENED = Date.UTC(2026, 11, 31, 12, 2, 17, 345);
/** The figures this server doesn't measure, as it sends them: JSON's null. */
const UNMEASURED: Pick<ActivityWindow, "time" | "wait" | "cpu" | "usage"> = JSON.parse('{"time":null,"wait":null,"cpu":null,"usage":null}');

/**
 * The organization's server as the page reaches it. Each question with its own end is a whole read of the history. A
 * window counts what finished in it up to that end, as `summarizeHistory` in @jive-sh/workflow-platform does, and a run
 * starting or finishing sends every followed question a new answer, as Convex does.
 */
function playServer() {
  let paused = false;
  const finishes = new Array<number>();
  const running = new Array<ActivityTask>();
  const reads = new Array<number>();
  const followed = new Set<{
    readonly asOf: number;
    readonly onSnapshot: (snapshot: ActivityRuntime) => unknown;
    readonly onError: (error: Error) => unknown;
  }>();
  const windowAt = (asOf: number, hours: number): ActivityWindow => {
    const completed = finishes.filter((at) => at >= asOf - hours * HOUR && at <= asOf).length;
    return { count: completed, completed, ...UNMEASURED };
  };
  const answer = (asOf: number): ActivityRuntime => {
    reads.push(asOf);
    return {
      asOf,
      workflow: { running: [...running], queued: [], windows: { 1: windowAt(asOf, 1), 24: windowAt(asOf, 24), 168: windowAt(asOf, 168) } },
      steps: {},
      edges: {},
    };
  };
  const client: ActivityClient = {
    onUpdate(_query, { asOf }, onSnapshot, onError) {
      const question = { asOf, onSnapshot, onError };
      followed.add(question);
      if (!paused) onSnapshot(answer(asOf));
      return () => {
        followed.delete(question);
      };
    },
  };
  return {
    client,
    reads,
    isFollowed: () => followed.size > 0,
    pauseAnswers() {
      paused = true;
    },
    /** Captures the original subscription, even if delivery happens after it was stopped. */
    delivery(modelGroups: NonNullable<ActivityRuntime["modelGroups"]>) {
      const question = Option.getOrThrow(Arr.head([...followed]));
      const snapshot = { ...answer(question.asOf), modelGroups };
      return () => question.onSnapshot(snapshot);
    },
    finish(at: number) {
      finishes.push(at);
      for (const question of followed) question.onSnapshot(answer(question.asOf));
    },
    start(task: ActivityTask) {
      running.push(task);
      for (const question of followed) question.onSnapshot(answer(question.asOf));
    },
    fail() {
      for (const question of followed) question.onError(new Error("The readings broke"));
    },
  };
}

/** A clock that moves only when the test moves it, with the one timer the page sets on it. */
function playClock(start: number) {
  let now = start;
  let maybeDue = Option.none<{ readonly at: number; readonly run: () => void }>();
  const timer: Timer = {
    start(run, milliseconds) {
      maybeDue = Option.some({ at: now + milliseconds, run });
    },
    stop() {
      maybeDue = Option.none();
    },
  };
  return {
    now: () => now,
    timer,
    isTimerSet: () => Option.isSome(maybeDue),
    wakeLate(milliseconds: number) {
      const due = Option.getOrThrow(maybeDue);
      maybeDue = Option.none();
      now += milliseconds;
      due.run();
    },
    /** Moves the clock on, running the timer at each moment it comes due on the way. */
    advance(milliseconds: number) {
      const end = now + milliseconds;
      for (;;) {
        const maybeNext = maybeDue;
        if (Option.isNone(maybeNext) || maybeNext.value.at > end) break;
        maybeDue = Option.none();
        now = maybeNext.value.at;
        maybeNext.value.run();
      }
      now = end;
    },
  };
}

function openPage({ isVisible }: { readonly isVisible: boolean }) {
  const clock = playClock(OPENED);
  const server = playServer();
  const visibility = createSentVisibility(isVisible);
  const shown = new Array<ActivityRuntime>();
  const close = followActivity({
    client: server.client,
    workflow: "review",
    onSnapshot: (snapshot) => shown.push(snapshot),
    onError: () => {},
    visibility,
    now: clock.now,
    timer: clock.timer,
  });
  /** How many runs the page shows finished in the last `hours`. */
  const finishedIn = (hours: 1 | 24 | 168) => Option.getOrThrow(Option.fromNullOr(Option.getOrThrow(Arr.last(shown)).workflow.windows[hours].completed));
  /** Whole reads asked for while `happen` runs. */
  const readsWhile = (happen: () => void) => {
    const before = server.reads.length;
    happen();
    return server.reads.length - before;
  };
  /** How long the page shows a running task has run, as the dashboard reckons it: its snapshot's `asOf` less the task's `since`. */
  const ranFor = (id: string) => {
    const snapshot = Option.getOrThrow(Arr.last(shown));
    const running = Option.getOrElse(Option.fromNullOr(snapshot.workflow.running), () => []);
    const task = Option.getOrThrow(Arr.findFirst(running, (one) => one.id === id));
    return snapshot.asOf - task.since;
  };
  return { clock, server, visibility, shown, close, finishedIn, ranFor, readsWhile };
}

test("an idle page that can be seen asks 12 times an hour, where it asked 120", () => {
  const page = openPage({ isVisible: true });
  expect(page.server.reads).toHaveLength(1);
  const shownBefore = page.shown.length;
  expect(page.readsWhile(() => page.clock.advance(HOUR))).toBe(12);
  // Every 30 seconds it shows the last answer again with the time moved on, which asks the server for nothing.
  expect(page.shown.length - shownBefore).toBe(120);
});

test("a busy page asks again for each change and 12 more times an hour, and shows each finish at once", () => {
  const page = openPage({ isVisible: true });
  const reads = page.readsWhile(() => {
    for (let finished = 1; finished <= 60; finished++) {
      page.clock.advance(MINUTE);
      page.server.finish(page.clock.now());
      expect(page.finishedIn(24)).toBe(finished);
    }
  });
  expect(reads).toBe(60 + 12);
});

test("finished work leaves the last hour between 55 and 60 minutes after it finished, and stays in the last day", () => {
  const page = openPage({ isVisible: true });
  page.server.finish(OPENED);
  expect(page.finishedIn(1)).toBe(1);
  page.clock.advance(HOUR - 5 * MINUTE - 1);
  expect(page.finishedIn(1)).toBe(1);
  page.clock.advance(5 * MINUTE + 1);
  expect(page.finishedIn(1)).toBe(0);
  expect(page.finishedIn(24)).toBe(1);
});

test("a hidden page asks for nothing, whatever finishes and however long it stays hidden", () => {
  const page = openPage({ isVisible: true });
  page.visibility.set(false);
  const reads = page.readsWhile(() => {
    for (let tenMinutes = 1; tenMinutes <= 12; tenMinutes++) {
      page.clock.advance(10 * MINUTE);
      page.server.finish(page.clock.now());
    }
  });
  expect(reads).toBe(0);
  expect(page.server.isFollowed()).toBe(false);
  expect(page.clock.isTimerSet()).toBe(false);
});

test("a page seen again asks once and shows what is current", () => {
  const page = openPage({ isVisible: true });
  page.server.finish(OPENED);
  page.clock.advance(10 * MINUTE);
  page.visibility.set(false);
  page.clock.advance(40 * MINUTE);
  page.server.finish(page.clock.now());
  page.clock.advance(20 * MINUTE);
  expect(page.readsWhile(() => page.visibility.set(true))).toBe(1);
  // The first run finished 70 minutes ago and left the last hour while the page was hidden. The second finished 20 minutes ago.
  expect(page.finishedIn(1)).toBe(1);
  expect(page.finishedIn(24)).toBe(2);
  expect(page.readsWhile(() => page.clock.advance(HOUR))).toBe(12);
});

test("a page opened hidden asks for nothing until it is seen", () => {
  const page = openPage({ isVisible: false });
  page.clock.advance(30 * MINUTE);
  expect(page.server.reads).toHaveLength(0);
  page.visibility.set(true);
  expect(page.server.reads).toHaveLength(1);
});

test("a closed page follows nothing and asks for nothing, even when it is seen again", () => {
  const page = openPage({ isVisible: true });
  page.close();
  const reads = page.readsWhile(() => {
    page.clock.advance(HOUR);
    page.visibility.set(false);
    page.visibility.set(true);
  });
  expect(reads).toBe(0);
  expect(page.server.isFollowed()).toBe(false);
  expect(page.clock.isTimerSet()).toBe(false);
});

test.each([0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((ticks) => ({ ticks })))(
  "a task running for 1 minute reads 1 minute $ticks half-minutes into a step, and never more than it has run",
  ({ ticks }) => {
    const page = openPage({ isVisible: true });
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

test("after a failed read the page shows nothing old again until the server answers", () => {
  const page = openPage({ isVisible: true });
  page.server.fail();
  const shownBefore = page.shown.length;
  page.clock.advance(activityAsOf(OPENED) - OPENED - 1);
  expect(page.shown.length).toBe(shownBefore);
  page.clock.advance(1);
  expect(page.shown.length).toBe(shownBefore + 1);
});

const installed = { name: "claude", icon: "anthropic", connector: "Installed", subscription: { id: 2, plan: "Pro" }, windows: [] };
const worker = (reportExpiresAt: number, id = 0) => ({
  name: "claude",
  icon: "anthropic",
  connector: "Worker",
  subscription: { id, plan: "Max" },
  windows: [{ window: "5-hour", remainingPercent: 73, resetsAt: OPENED + HOUR }],
  reportExpiresAt,
});
const unavailable = { name: "claude", icon: "" };
const latestGroups = (page: ReturnType<typeof openPage>) => Option.getOrThrow(Option.fromUndefinedOr(Option.getOrThrow(Arr.last(page.shown)).modelGroups));

test("each worker expires at its own deadline without a history read or choosing a fallback", () => {
  const page = openPage({ isVisible: true });
  const first = worker(OPENED + 1234);
  const second = worker(OPENED + MINUTE, 1);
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
  expect(reads).toBe(0);
  expect(report.writers.choices).toEqual([first, second, installed]);
});

test("an expired reading cannot change a server decision that no model is eligible", () => {
  const page = openPage({ isVisible: true });
  const none: Pick<NonNullable<ActivityRuntime["modelGroups"]>[string], "active"> = JSON.parse('{"active":null}');
  page.server.delivery({ writers: { ...none, choices: [worker(OPENED + 1)] } })();
  page.clock.advance(1);
  expect(latestGroups(page)).toEqual({ writers: { ...none, choices: [unavailable] } });
});

test("a newer report moves the deadline and a late wake removes expired readings immediately", () => {
  const page = openPage({ isVisible: true });
  const group = (at: number) => ({ writers: { active: 0, choices: [worker(at)] } });
  page.server.delivery(group(OPENED + 1000))();
  const refreshed = group(OPENED + MINUTE);
  page.server.delivery(refreshed)();
  page.clock.advance(1000);
  expect(latestGroups(page)).toEqual(refreshed);
  page.clock.wakeLate(MINUTE);
  const expired = { writers: { active: -1, choices: [unavailable] } };
  expect(latestGroups(page)).toEqual(expired);
  page.server.delivery(refreshed)();
  expect(latestGroups(page)).toEqual(expired);
});

test.each([true, false])("a pending answer cannot prolong a report after rollover or resume (hidden %s)", (hidden) => {
  const page = openPage({ isVisible: true });
  const end = activityAsOf(OPENED);
  const deliver = (at: number) => page.server.delivery({ writers: { active: 0, choices: [worker(at)] } });
  deliver(end + 1)();
  const late = deliver(end + 5000);
  page.server.pauseAnswers();
  if (hidden) page.visibility.set(false);
  page.clock.advance(end + 1 - OPENED);
  if (hidden) page.visibility.set(true);
  late();
  expect(latestGroups(page)).toEqual({ writers: { active: -1, choices: [unavailable] } });
});

const APP_STATES: Array<{ readonly name: string; readonly maybeState: Option.Option<string>; readonly follows: boolean }> = [
  { name: "active", maybeState: Option.some("active"), follows: true },
  { name: "inactive", maybeState: Option.some("inactive"), follows: true },
  { name: "unknown", maybeState: Option.some("unknown"), follows: true },
  { name: "not known yet", maybeState: Option.none(), follows: true },
  { name: "background", maybeState: Option.some("background"), follows: false },
];

test.each(APP_STATES)("an app that is $name follows: $follows", ({ maybeState, follows }) => {
  const page = openPage({ isVisible: isAppStateShown(maybeState) });
  expect(page.server.isFollowed()).toBe(follows);
});

test("an app passing through inactive keeps following without asking again, and stops in the background", () => {
  const page = openPage({ isVisible: isAppStateShown(Option.some("active")) });
  expect(page.readsWhile(() => page.visibility.set(isAppStateShown(Option.some("inactive"))))).toBe(0);
  expect(page.server.isFollowed()).toBe(true);
  page.visibility.set(isAppStateShown(Option.some("background")));
  expect(page.server.isFollowed()).toBe(false);
});
