import { expect, test } from "bun:test";
import { Option } from "effect";
import { newestRuns } from "../workflowRuns";
import {
  endedText,
  keptRunsStatusText,
  keptRunsText,
  limitText,
  nextIosAnnouncement,
  runFiguresStatusText,
  runOutcomeText,
  runText,
  taskPartsText,
  taskTotalText,
  taskTotalsOf,
  whenText,
} from "./workflowRunTexts";

const run = { task: "t", call: 1, status: "ended", maybeEndedAt: Option.none(), maybeEndState: Option.none(), maybeError: Option.none() };
const now = Date.UTC(2026, 11, 8, 19, 30);

test("a run's outcome is a mark and a word", () => {
  expect(runOutcomeText({ ...run, status: "running" })).toBe("▶ Running");
  expect(runOutcomeText({ ...run, maybeError: Option.some("boom") })).toBe("✗ Failed");
  expect(runOutcomeText({ ...run, maybeEndState: Option.some("installed") })).toBe("■ installed");
  expect(runOutcomeText({ ...run, status: "skipped" })).toBe("■ skipped");
});

test("a time today shows its clock time, an older one its date, and both how long ago", () => {
  expect(whenText({ at: now - 3 * 60_000, now })).toBe("7:27 PM · 3 minutes ago");
  expect(whenText({ at: now - 2 * 86_400_000, now })).toBe("Dec 6, 7:30 PM · 2 days ago");
});

test("figures over every run kept say when they were read, with the date when it wasn't today", () => {
  expect(keptRunsText({ partlyCounted: [], readAt: now - 3 * 60_000, now })).toBe("Every run the server keeps, as of 7:27 PM");
  expect(keptRunsText({ partlyCounted: [], readAt: now - 2 * 86_400_000, now })).toBe("Every run the server keeps, as of Dec 6, 7:30 PM");
});

test("figures that leave older runs out name the steps they leave them out of", () => {
  const readAt = now - 3 * 60_000;
  expect(keptRunsText({ partlyCounted: ["judge"], readAt, now })).toBe("Every run the server keeps, except older runs of judge, as of 7:27 PM");
  expect(keptRunsText({ partlyCounted: ["draft", "judge"], readAt, now })).toBe("Every run the server keeps, except older runs of draft, judge, as of 7:27 PM");
});

test("refreshing keeps the time and any steps with incomplete counts in the announcement", () => {
  const coverage = { partlyCounted: ["judge"], readAt: now - 3 * 60_000, now };
  const text = "Every run the server keeps, except older runs of judge, as of 7:27 PM";
  expect(keptRunsStatusText({ ...coverage, isReading: true })).toBe(`${text} · Refreshing…`);
  expect(keptRunsStatusText({ ...coverage, isReading: false })).toBe(text);
});

test("run-figures live-region status covers loading, failed retry, retry failure, and loaded states", () => {
  const coverage = { partlyCounted: ["judge"], readAt: now - 3 * 60_000, now };
  const loaded = "Every run the server keeps, except older runs of judge, as of 7:27 PM";
  expect(runFiguresStatusText({ state: "loading" })).toEqual(Option.none());
  expect(runFiguresStatusText({ state: "failed", isReading: false, hasRetried: false })).toEqual(Option.none());
  expect(runFiguresStatusText({ state: "failed", isReading: true, hasRetried: true })).toEqual(Option.some("Refreshing run figures…"));
  expect(runFiguresStatusText({ state: "failed", isReading: false, hasRetried: true })).toEqual(Option.some("Couldn’t refresh run figures."));
  expect(runFiguresStatusText({ state: "ready", coverage, isReading: false })).toEqual(Option.some(loaded));
  expect(runFiguresStatusText({ state: "ready", coverage, isReading: true })).toEqual(Option.some(`${loaded} · Refreshing…`));
});

test("iOS live-region transitions suppress initial mount, announce empty-to-nonempty retries, and skip duplicates or empty text", () => {
  const loaded = "Every run the server keeps, as of 7:27 PM";
  // Initial mount with non-empty text (or loading -> initial loaded) does not announce.
  const initialLoaded = nextIosAnnouncement({ maybePrevious: Option.none(), mounted: true, maybeText: Option.some(loaded) });
  expect(initialLoaded).toEqual({ maybeNext: Option.some(loaded), maybeAnnouncement: Option.none() });
  const whileLoading = nextIosAnnouncement({ maybePrevious: Option.none(), mounted: false, maybeText: Option.none() });
  expect(whileLoading).toEqual({ maybeNext: Option.none(), maybeAnnouncement: Option.none() });
  const afterLoading = nextIosAnnouncement({ maybePrevious: whileLoading.maybeNext, mounted: true, maybeText: Option.some(loaded) });
  expect(afterLoading).toEqual({ maybeNext: Option.some(loaded), maybeAnnouncement: Option.none() });
  // Same text re-rendered does not re-announce.
  expect(nextIosAnnouncement({ maybePrevious: afterLoading.maybeNext, mounted: true, maybeText: Option.some(loaded) })).toEqual({
    maybeNext: Option.some(loaded),
    maybeAnnouncement: Option.none(),
  });
  // Initial mount with empty text (failed initial read) does not announce, then empty -> non-empty on retry announces.
  const initialFailed = nextIosAnnouncement({ maybePrevious: Option.none(), mounted: true, maybeText: Option.none() });
  expect(initialFailed).toEqual({ maybeNext: Option.some(""), maybeAnnouncement: Option.none() });
  const retrying = nextIosAnnouncement({ maybePrevious: initialFailed.maybeNext, mounted: true, maybeText: Option.some("Refreshing run figures…") });
  expect(retrying).toEqual({ maybeNext: Option.some("Refreshing run figures…"), maybeAnnouncement: Option.some("Refreshing run figures…") });
  // Transition to failure or loaded status announces the new text.
  const retryFailed = nextIosAnnouncement({ maybePrevious: retrying.maybeNext, mounted: true, maybeText: Option.some("Couldn’t refresh run figures.") });
  expect(retryFailed).toEqual({ maybeNext: Option.some("Couldn’t refresh run figures."), maybeAnnouncement: Option.some("Couldn’t refresh run figures.") });
  const retrySucceeded = nextIosAnnouncement({ maybePrevious: retrying.maybeNext, mounted: true, maybeText: Option.some(loaded) });
  expect(retrySucceeded).toEqual({ maybeNext: Option.some(loaded), maybeAnnouncement: Option.some(loaded) });
  // Transition to empty does not announce, and a later empty -> non-empty transition announces again.
  const cleared = nextIosAnnouncement({ maybePrevious: retrySucceeded.maybeNext, mounted: true, maybeText: Option.none() });
  expect(cleared).toEqual({ maybeNext: Option.some(""), maybeAnnouncement: Option.none() });
  expect(nextIosAnnouncement({ maybePrevious: cleared.maybeNext, mounted: true, maybeText: Option.some("Refreshing run figures…") })).toEqual({
    maybeNext: Option.some("Refreshing run figures…"),
    maybeAnnouncement: Option.some("Refreshing run figures…"),
  });
});

test("a run line names its step, outcome and start", () => {
  expect(runText({ run: { ...run, step: "judge", status: "running", startedAt: now - 60_000 }, now })).toBe("judge · ▶ Running · 7:29 PM · 1 minute ago");
});

test("task counts and end states read as one line each", () => {
  const totals = taskTotalsOf({ inSteps: 2, queued: 1234, ends: [{ tasks: 8 }, { tasks: 0 }, { tasks: 2 }] });
  expect(totals).toEqual({ total: 1246, ended: 10, running: 2, waiting: 1234 });
  expect(totals.ended + totals.running + totals.waiting).toBe(totals.total);
  expect(taskTotalText(totals.total)).toBe("1,246 tasks");
  expect(taskTotalText(1)).toBe("1 task");
  expect(taskPartsText(totals)).toBe("10 ended · 2 running · 1,234 waiting");
  expect(
    endedText([
      { end: "installed", tasks: 8 },
      { end: "rejected", tasks: 0 },
      { end: "failed", tasks: 2 },
    ]),
  ).toBe("installed 8 · failed 2");
  expect(endedText([{ end: "installed", tasks: 0 }])).toBe("None");
});

test("the newest runs of all steps come first, cut to the count", () => {
  const runs = newestRuns({
    count: 3,
    byStep: [
      {
        step: "a",
        runs: [
          { ...run, startedAt: 5 },
          { ...run, startedAt: 1 },
        ],
      },
      {
        step: "b",
        runs: [
          { ...run, status: "running", startedAt: 9 },
          { ...run, startedAt: 3 },
        ],
      },
      { step: "c", runs: [] },
    ],
  });
  expect(runs.map(({ step, startedAt }) => `${step}${startedAt}`)).toEqual(["b9", "a5", "b3"]);
});

test("a limit reads as its runs now of how many may run at once", () => {
  expect(limitText({ label: "Agents", inUse: 1, limit: 3 })).toBe("Agents: 1 running of 3");
  expect(limitText({ label: "CPU", inUse: 0, limit: 1200 })).toBe("CPU: 0 running of 1,200");
});
