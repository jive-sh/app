import { expect, test } from "bun:test";
import { Option } from "effect";
import { getMostStopped, partlyCountedSteps, queuedAgentSteps, runOutputs, type StepRunStats, whereRunsStopped } from "./workflowRuns";
import { fileWritesText, getStopReasonsText, medianText, mostStoppedText, runOutputText, runOutputsText, stepStopsText } from "./pages/workflowRunTexts";

const NONE: StepRunStats = {
  calls: 0,
  running: 0,
  failed: 0,
  endStates: [],
  filesWritten: 0,
  tasks: 0,
  perTask: { wallSeconds: { median: 0 } },
  maybeCountedSince: Option.none(),
};
/** One step's figures, with the ones that aren't given at nothing. */
const stats = (input: object): StepRunStats => ({ ...NONE, ...input });

const QUEUES: Parameters<typeof queuedAgentSteps>[0] = {
  steps: [
    { id: "draft", kind: "agent", endStates: [] },
    { id: "review", kind: "agent", endStates: [] },
    { id: "install", kind: "code", endStates: [] },
  ],
  lines: [
    { id: "start", from: { event: "arrived" }, to: { step: "draft" } },
    { id: "resume", from: { end: "parked" }, to: { step: "draft" } },
    { id: "install", from: { step: "draft", endState: "done" }, to: { step: "install" } },
  ],
};
const WAITING = [
  { line: "start", tasks: 2 },
  { line: "resume", tasks: 3 },
  { line: "install", tasks: 50 },
  { line: "unknown", tasks: 70 },
];

test("agent queues sum incoming line counts, including a consumed end state", () => {
  expect(queuedAgentSteps(QUEUES, { lines: WAITING, maybeManual: Option.none() })).toEqual([{ step: "draft", queued: 5 }]);
});

test("a task moved by hand to an agent step counts in front of it, and one moved to a code step doesn't", () => {
  const maybeManual = Option.some([
    { step: "draft", tasks: 1 },
    { step: "review", tasks: 4 },
    { step: "install", tasks: 8 },
  ]);
  expect(queuedAgentSteps(QUEUES, { lines: WAITING, maybeManual })).toEqual([
    { step: "draft", queued: 6 },
    { step: "review", queued: 4 },
  ]);
});

test("a step whose older runs weren't counted is named, and one counted whole isn't", () => {
  const counted = [
    { step: "draft", answer: stats({ calls: 12 }) },
    { step: "judge", answer: stats({ calls: 10_000, maybeCountedSince: Option.some(1) }) },
  ];
  expect(partlyCountedSteps(counted)).toEqual(["judge"]);
});

// draft → judge; judge wins → install, loses → the workflow's end; install done → end "installed", which review takes from.
const lines = [
  { from: { event: "arrive" }, to: { step: "draft" } },
  { from: { step: "draft", endState: "done" }, to: { step: "judge" } },
  { from: { step: "judge", endState: "wins" }, to: { step: "install" } },
  { from: { step: "judge", endState: "loses" }, to: { end: "rejected" } },
  { from: { step: "install", endState: "done" }, to: { end: "installed" } },
  { from: { end: "installed" }, to: { step: "review" } },
];

test("each step's runs split into running, went on and stopped, which add up, with why the stopped ones stopped", () => {
  const stops = whereRunsStopped({
    steps: ["draft", "judge", "install", "review"],
    lines,
    stats: [
      { step: "draft", answer: stats({ calls: 12, endStates: [{ endState: "done", runs: 12 }], tasks: 12, perTask: { wallSeconds: { median: 130 } } }) },
      {
        step: "judge",
        answer: stats({
          calls: 13,
          running: 2,
          failed: 1,
          endStates: [
            { endState: "wins", runs: 7 },
            { endState: "loses", runs: 2 },
            { endState: "unplanned", runs: 0 },
          ],
          tasks: 11,
          perTask: { wallSeconds: { median: 240 } },
        }),
      },
      { step: "install", answer: stats({ calls: 7, endStates: [{ endState: "done", runs: 7 }], tasks: 7, perTask: { wallSeconds: { median: 35 } } }) },
      { step: "review", answer: stats({}) },
    ],
  });
  expect(stops.map(({ step, runs, running, wentOn, stopped }) => ({ step, runs, running, wentOn, stopped }))).toEqual([
    { step: "draft", runs: 12, running: 0, wentOn: 12, stopped: 0 },
    // One run ended with neither an end state nor a failure, so 13 calls still add up.
    { step: "judge", runs: 13, running: 2, wentOn: 7, stopped: 4 },
    // "installed" is a queue review takes from, so reaching it goes on.
    { step: "install", runs: 7, running: 0, wentOn: 7, stopped: 0 },
    { step: "review", runs: 0, running: 0, wentOn: 0, stopped: 0 },
  ]);
  for (const step of stops) expect(step.running + step.wentOn + step.stopped).toBe(step.runs);
  expect(stops.map(stepStopsText)).toEqual([
    "12 runs: 0 running · 12 went on · 0 stopped",
    "13 runs: 2 running · 7 went on · 4 stopped",
    "7 runs: 0 running · 7 went on · 0 stopped",
    "0 runs",
  ]);
  expect(stops.map(getStopReasonsText)).toEqual([
    Option.none(),
    Option.some("Stopped: ■ loses 2 · ✗ failed 1 · ■ no end state 1"),
    Option.none(),
    Option.none(),
  ]);
  expect(stops.map(({ maybeMedianSeconds }) => Option.map(maybeMedianSeconds, medianText))).toEqual([
    Option.some("Median 2 min 10 s a task"),
    Option.some("Median 4 min a task"),
    Option.some("Median 35 s a task"),
    Option.none(),
  ]);
  expect(mostStoppedText({ maybeMost: getMostStopped(stops), anyRuns: true })).toBe("Most stopped at judge: 4 of 13 runs");
});

test("of steps where as many runs stopped, the first is named", () => {
  const lost = { calls: 2, endStates: [{ endState: "lost", runs: 2 }] };
  const stops = whereRunsStopped({
    steps: ["a", "b", "c"],
    lines: [],
    stats: [
      { step: "a", answer: stats({}) },
      { step: "b", answer: stats(lost) },
      { step: "c", answer: stats(lost) },
    ],
  });
  expect(Option.map(getMostStopped(stops), ({ step }) => step)).toEqual(Option.some("b"));
});

test("an end state with no line out of its step stops there", () => {
  const stops = whereRunsStopped({
    steps: ["solo"],
    lines: [],
    stats: [{ step: "solo", answer: stats({ calls: 2, endStates: [{ endState: "odd", runs: 2 }] }) }],
  });
  expect(stops).toMatchObject([{ wentOn: 0, stopped: 2 }]);
});

test("the first line says when no run stopped, and when no run is kept", () => {
  expect(mostStoppedText({ maybeMost: getMostStopped([]), anyRuns: true })).toBe("No run stopped");
  expect(mostStoppedText({ maybeMost: getMostStopped([]), anyRuns: false })).toBe("No runs kept yet");
  expect(getMostStopped(whereRunsStopped({ steps: ["a"], lines: [], stats: [{ step: "a", answer: stats({}) }] }))).toEqual(Option.none());
});

test("recorded outcomes and file writes total the step rows, including writes without an end state", () => {
  const written = { endState: "written", runs: 2 };
  const outputs = runOutputs([
    { step: "draft", answer: stats({ calls: 3, endStates: [written, { endState: "skipped", runs: 0 }], filesWritten: 4 }) },
    { step: "judge", answer: stats({ calls: 2, endStates: [written] }) },
    { step: "install", answer: stats({ calls: 1, failed: 1, filesWritten: 1 }) },
    { step: "review", answer: stats({ calls: 1, running: 1 }) },
  ]);
  expect(outputs).toEqual({
    calls: 7,
    outcomes: 4,
    filesWritten: 5,
    steps: [
      { step: "draft", endStates: [written], filesWritten: 4 },
      { step: "judge", endStates: [written], filesWritten: 0 },
      { step: "install", endStates: [], filesWritten: 1 },
    ],
  });
  expect(runOutputsText(outputs)).toBe("4 recorded outcomes · 5 file writes");
  expect(fileWritesText(1)).toBe("1 file write");
  expect(runOutputText({ endState: "written", runs: 1 })).toBe("■ written · 1 run");
});

test("no retained runs and retained runs without output have distinct messages", () => {
  expect(runOutputsText(runOutputs([]))).toBe("No runs kept yet");
  const output = runOutputs([{ step: "judge", answer: stats({ calls: 1, running: 1 }) }]);
  expect(output.steps).toEqual([]);
  expect(runOutputsText(output)).toBe("No outcomes or file writes recorded yet");
});
