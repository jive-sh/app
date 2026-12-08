import { duration } from "@jive-sh/workflow-platform/dashboard/words.ts";
import type { RecentRun, StepStops, StopReason } from "../workflowRuns";
import { agoText } from "./deviceTexts";

/** What became of a run, in words with a mark, so no colour is needed: `▶ Running`, `✗ Failed`, or `■ <its end state>`. */
export function runOutcomeText(run: Pick<RecentRun, "status" | "endState" | "error">): string {
  if (run.status === "running") return "▶ Running";
  if (run.error !== undefined) return "✗ Failed";
  return "■ " + (run.endState ?? run.status);
}

/** When something happened: the local clock time, with the date when it wasn't today, then how long ago: `7:04 PM · 3 minutes ago`. */
export function whenText({ at, now, timeZone }: { readonly at: number; readonly now: number; readonly timeZone?: string }): string {
  const zone = timeZone === undefined ? {} : { timeZone };
  const day = (time: number) => new Date(time).toLocaleDateString("en-US", zone);
  const clock = day(at) === day(now)
    ? new Date(at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", ...zone })
    : new Date(at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", ...zone });
  return `${clock} · ${agoText({ at, now })}`;
}

/** One run as the page lists it: `judge · ▶ Running · 7:04 PM · 3 minutes ago`. */
export const runText = ({ run, now, timeZone }: { readonly run: RecentRun; readonly now: number; readonly timeZone?: string }): string =>
  `${run.step} · ${runOutcomeText(run)} · ${whenText({ at: run.startedAt, now, ...(timeZone === undefined ? {} : { timeZone }) })}`;

/** A workflow's tasks split three ways that add up to its total: at an end state, in a step, and waiting on a line between steps. */
export interface TaskTotals {
  readonly total: number;
  readonly ended: number;
  readonly running: number;
  readonly waiting: number;
}

export const taskTotalsOf = ({ inSteps, queued, ends }: { readonly inSteps: number; readonly queued: number; readonly ends: ReadonlyArray<{ readonly tasks: number }> }): TaskTotals => {
  const ended = ends.reduce((sum, { tasks }) => sum + tasks, 0);
  return { total: ended + inSteps + queued, ended, running: inSteps, waiting: queued };
};

const count = (n: number) => n.toLocaleString("en-US");

/** `11 tasks`, `1 task`. */
export const taskTotalText = (total: number): string => `${count(total)} ${total === 1 ? "task" : "tasks"}`;

/** The parts the total adds up from, in the bar's order: `8 ended · 2 running · 1 waiting`. */
export const taskPartsText = ({ ended, running, waiting }: TaskTotals): string => `${count(ended)} ended · ${count(running)} running · ${count(waiting)} waiting`;

/** The end states tasks reached, each with its count, the empty ones left out: `installed 8 · rejected 2`, or `None`. */
export const endedText = (ends: ReadonlyArray<{ readonly end: string; readonly tasks: number }>): string => {
  const reached = ends.filter(({ tasks }) => tasks > 0);
  return reached.length === 0 ? "None" : reached.map(({ end, tasks }) => `${end} ${tasks.toLocaleString("en-US")}`).join(" · ");
};

/** One limit, its runs now of how many may run at once: `Agents: 1 running of 3`. */
export const limitText = ({ label, inUse, limit }: { readonly label: string; readonly inUse: number; readonly limit: number }): string =>
  `${label}: ${inUse.toLocaleString("en-US")} running of ${limit.toLocaleString("en-US")}`;

const counted = (count: number, label: string) => `${count.toLocaleString("en-US")} ${label}${count === 1 ? "" : "s"}`;
const runsText = (count: number) => counted(count, "run");

export const fileWritesText = (count: number): string => counted(count, "file write");

export const runOutputText = ({ endState, runs }: { readonly endState: string; readonly runs: number }): string =>
  `■ ${endState} · ${runsText(runs)}`;

export function runOutputsText({ calls, outcomes, filesWritten }: {
  readonly calls: number;
  readonly outcomes: number;
  readonly filesWritten: number;
}): string {
  if (calls === 0) return "No runs kept yet";
  if (outcomes === 0 && filesWritten === 0) return "No outcomes or file writes recorded yet";
  return `${counted(outcomes, "recorded outcome")} · ${fileWritesText(filesWritten)}`;
}

/** One step's runs and how they split: `12 runs: 2 running · 7 went on · 3 stopped`, or `0 runs`. */
export const stepStopsText = ({ runs, running, wentOn, stopped }: StepStops): string =>
  runs === 0 ? runsText(0) : `${runsText(runs)}: ${running.toLocaleString("en-US")} running · ${wentOn.toLocaleString("en-US")} went on · ${stopped.toLocaleString("en-US")} stopped`;

const reasonText = (reason: StopReason): string =>
  reason.kind === "failed" ? "✗ failed" : reason.kind === "noEndState" ? "■ no end state" : "■ " + reason.endState;

/** Why a step's stopped runs stopped, each with its count: `Stopped: ■ loses 2 · ✗ failed 1`; nothing when none stopped. */
export const stopReasonsText = ({ reasons }: StepStops): string | undefined =>
  reasons.length === 0 ? undefined : "Stopped: " + reasons.map(({ reason, runs }) => `${reasonText(reason)} ${runs.toLocaleString("en-US")}`).join(" · ");

/** `Median 4 min a task`, in the workflow platform's own duration words. */
export const medianText = (seconds: number): string => `Median ${duration(seconds * 1000)} a task`;

/** The section's first line: where the most runs stopped, or that none did, or that no run is kept. */
export const mostStoppedText = (input: { readonly most: StepStops | undefined; readonly anyRuns: boolean }): string =>
  !input.anyRuns ? "No runs kept yet" : input.most === undefined ? "No run stopped"
    : `Most stopped at ${input.most.step}: ${input.most.stopped.toLocaleString("en-US")} of ${runsText(input.most.runs)}`;
