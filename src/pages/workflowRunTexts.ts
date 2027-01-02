import { duration } from "@jive-sh/workflow-platform/dashboard/words.ts";
import { Option } from "effect";
import type { RecentRun, StepStops, StopReason } from "../workflowRuns";
import { agoText } from "./deviceTexts";

/** What became of a run, in words with a mark, so no colour is needed: `▶ Running`, `✗ Failed`, or `■ <its end state>`. */
export function runOutcomeText({ status, maybeEndState, maybeError }: Pick<RecentRun, "status" | "maybeEndState" | "maybeError">): string {
  if (status === "running") return "▶ Running";
  if (Option.isSome(maybeError)) return "✗ Failed";
  return "■ " + Option.getOrElse(maybeEndState, () => status);
}

/** The local clock time of a moment, with the date when it wasn't today: `7:04 PM` or `Dec 30, 7:04 PM`. */
function clockText({ at, now }: { readonly at: number; readonly now: number }): string {
  const day = (time: number) => new Date(time).toLocaleDateString("en-US");
  return day(at) === day(now)
    ? new Date(at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })
    : new Date(at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

/** When something happened, then how long ago: `7:04 PM · 3 minutes ago`. */
export const whenText = ({ at, now }: { readonly at: number; readonly now: number }): string => `${clockText({ at, now })} · ${agoText({ at, now })}`;

/**
 * Which runs the figures cover, and when they were read: `Every run the server keeps, as of 7:04 PM`, or with a step that has
 * more than the server counts, `Every run the server keeps, except older runs of judge, as of 7:04 PM`.
 */
export const keptRunsText = ({
  partlyCounted,
  readAt,
  now,
}: {
  readonly partlyCounted: ReadonlyArray<string>;
  readonly readAt: number;
  readonly now: number;
}): string => {
  const leftOut = partlyCounted.length === 0 ? "" : `, except older runs of ${partlyCounted.join(", ")}`;
  return `Every run the server keeps${leftOut}, as of ${clockText({ at: readAt, now })}`;
};

/** Keep the coverage and time visible while a screen reader announces the refresh. */
export const keptRunsStatusText = ({ isReading, ...coverage }: Parameters<typeof keptRunsText>[0] & { readonly isReading: boolean }): string => {
  const text = keptRunsText(coverage);
  return isReading ? `${text} · Refreshing…` : text;
};

export type RunFiguresStatusInput =
  | { readonly state: "loading" }
  | { readonly state: "failed"; readonly isReading: boolean; readonly hasRetried: boolean }
  | { readonly state: "ready"; readonly coverage: Parameters<typeof keptRunsText>[0]; readonly isReading: boolean };

/**
 * The live-region status for a workflow's run figures across loading, failed, and loaded states:
 * - `loading`: none while the initial read hasn't settled yet;
 * - `failed`: `Refreshing run figures…` while retrying, `Couldn’t refresh run figures.` after a retry fails, and none before any retry;
 * - `ready`: coverage and as-of time, with `· Refreshing…` while refreshing.
 */
export function runFiguresStatusText(input: RunFiguresStatusInput): Option.Option<string> {
  if (input.state === "loading") return Option.none();
  if (input.state === "failed") {
    if (input.isReading) return Option.some("Refreshing run figures…");
    return input.hasRetried ? Option.some("Couldn’t refresh run figures.") : Option.none();
  }
  return Option.some(keptRunsStatusText({ ...input.coverage, isReading: input.isReading }));
}

export interface IosAnnouncementStep {
  readonly maybeNext: Option.Option<string>;
  readonly maybeAnnouncement: Option.Option<string>;
}

/**
 * Models a polite live region for iOS VoiceOver, which has no native live regions:
 * - while `mounted` is false, resets the baseline and speaks nothing;
 * - on the first render `mounted` becomes true, records the initial text (including `""` on an initial failure) without speaking;
 * - on later renders while `mounted` stays true, speaks any non-empty text that differs from the previous value, including `""` to non-empty.
 */
export function nextIosAnnouncement({
  maybePrevious,
  mounted,
  maybeText,
}: {
  readonly maybePrevious: Option.Option<string>;
  readonly mounted: boolean;
  readonly maybeText: Option.Option<string>;
}): IosAnnouncementStep {
  if (!mounted) return { maybeNext: Option.none(), maybeAnnouncement: Option.none() };
  const text = Option.getOrElse(maybeText, () => "");
  return Option.match(maybePrevious, {
    onNone: () => ({ maybeNext: Option.some(text), maybeAnnouncement: Option.none() }),
    onSome: (previous) => ({
      maybeNext: Option.some(text),
      maybeAnnouncement: text !== "" && text !== previous ? Option.some(text) : Option.none(),
    }),
  });
}

/** One run as the page lists it: `judge · ▶ Running · 7:04 PM · 3 minutes ago`. */
export const runText = ({ run, now }: { readonly run: RecentRun; readonly now: number }): string =>
  `${run.step} · ${runOutcomeText(run)} · ${whenText({ at: run.startedAt, now })}`;

/** A workflow's tasks split three ways that add up to its total: at an end state, in a step, and waiting on a line between steps. */
export interface TaskTotals {
  readonly total: number;
  readonly ended: number;
  readonly running: number;
  readonly waiting: number;
}

export const taskTotalsOf = ({
  inSteps,
  queued,
  ends,
}: {
  readonly inSteps: number;
  readonly queued: number;
  readonly ends: ReadonlyArray<{ readonly tasks: number }>;
}): TaskTotals => {
  const ended = ends.reduce((sum, { tasks }) => sum + tasks, 0);
  return { total: ended + inSteps + queued, ended, running: inSteps, waiting: queued };
};

const count = (n: number) => n.toLocaleString("en-US");

/** `11 tasks`, `1 task`. */
export const taskTotalText = (total: number): string => `${count(total)} ${total === 1 ? "task" : "tasks"}`;

/** The parts the total adds up from, in the bar's order: `8 ended · 2 running · 1 waiting`. */
export const taskPartsText = ({ ended, running, waiting }: TaskTotals): string =>
  `${count(ended)} ended · ${count(running)} running · ${count(waiting)} waiting`;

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

export const runOutputText = ({ endState, runs }: { readonly endState: string; readonly runs: number }): string => `■ ${endState} · ${runsText(runs)}`;

export function runOutputsText({
  calls,
  outcomes,
  filesWritten,
}: {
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
  runs === 0
    ? runsText(0)
    : `${runsText(runs)}: ${running.toLocaleString("en-US")} running · ${wentOn.toLocaleString("en-US")} went on · ${stopped.toLocaleString("en-US")} stopped`;

const reasonText = (reason: StopReason): string =>
  reason.kind === "failed" ? "✗ failed" : reason.kind === "noEndState" ? "■ no end state" : "■ " + reason.endState;

/** Why a step's stopped runs stopped, each with its count: `Stopped: ■ loses 2 · ✗ failed 1`; none when none stopped. */
export const getStopReasonsText = ({ reasons }: StepStops): Option.Option<string> =>
  reasons.length === 0
    ? Option.none()
    : Option.some("Stopped: " + reasons.map(({ reason, runs }) => `${reasonText(reason)} ${runs.toLocaleString("en-US")}`).join(" · "));

/** `Median 4 min a task`, in the workflow platform's own duration words. */
export const medianText = (seconds: number): string => `Median ${duration(seconds * 1000)} a task`;

/** The section's first line: where the most runs stopped, or that none did, or that no run is kept. */
export const mostStoppedText = ({ maybeMost, anyRuns }: { readonly maybeMost: Option.Option<StepStops>; readonly anyRuns: boolean }): string =>
  !anyRuns
    ? "No runs kept yet"
    : Option.match(maybeMost, {
        onNone: () => "No run stopped",
        onSome: ({ step, stopped, runs }) => `Most stopped at ${step}: ${stopped.toLocaleString("en-US")} of ${runsText(runs)}`,
      });
