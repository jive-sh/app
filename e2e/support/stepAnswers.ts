import type { StepStatsResult } from "@jive-sh/workflow-platform/dashboard/index.ts";
import type { StepRunStats } from "../../src/workflowRuns";

/** What an organization's server answers about the runs of one step, all of it invented. */

const MINUTE = 60_000;

/** A step's figures, with what the page and the diagram's panel each read of them. */
export type StepStats = typeof StepRunStats.Encoded & StepStatsResult;
export const NO_SPEND: StepStats["spend"] = { fresh: 0, cacheWrite: 0, cacheRead: 0, output: 0, costUsd: 0 };
export const NO_STATS: StepStats = {
  calls: 0,
  running: 0,
  failed: 0,
  tasks: 0,
  endStates: [],
  filesWritten: 0,
  wallSeconds: 0,
  perTask: { wallSeconds: { median: 0, p90: 0 } },
  spend: NO_SPEND,
};
/** Two running, five went on, two terminal outcomes, one failed and two ended without an end state. */
export const JUDGE_STATS: StepStats = {
  ...NO_STATS,
  calls: 12,
  running: 2,
  failed: 1,
  tasks: 9,
  endStates: [
    { endState: "a candidate wins", runs: 3 },
    { endState: "no winner, a round left", runs: 2 },
    { endState: "no winner in the last round", runs: 2 },
  ],
  wallSeconds: 2160,
  perTask: { wallSeconds: { median: 240, p90: 300 } },
};

/** Two runs of an agent step, the newest still running. The other ended as given, with one transcript. */
export const stepRunsAt = ({
  now,
  endState,
  spend,
  transcript,
}: {
  readonly now: number;
  readonly endState: string;
  readonly spend: StepStats["spend"];
  readonly transcript: string;
}) => [
  { task: "task-2", call: 1, status: "running", startedAt: now - 2 * MINUTE, spend: NO_SPEND, transcripts: [] },
  {
    task: "task-1",
    call: 1,
    status: "ended",
    startedAt: now - 9 * MINUTE,
    endedAt: now - 8 * MINUTE,
    endState,
    modelChoice: { model: "claude-opus-5-5", connector: "First account" },
    spend,
    transcripts: [{ name: transcript, ref: "fixture/" + transcript }],
  },
];
