import type { WorkflowGraph } from "@jive-sh/workflow-platform";
import { Array as Arr, Option, pipe, Schema } from "effect";

/** The part of `workflowView:counts` the page reads. */
export const WorkflowCounts = pipe(
  Schema.Struct({
    lines: Schema.Array(Schema.Struct({ line: Schema.String, tasks: Schema.Number })),
    /** Tasks moved by hand to a step with several lines into it, which wait on none of them. A server before 7.3.0 has none. */
    maybeManual: Schema.OptionFromOptionalKey(Schema.Array(Schema.Struct({ step: Schema.String, tasks: Schema.Number }))),
  }),
  Schema.encodeKeys({ maybeManual: "manual" }),
);
type WorkflowCounts = typeof WorkflowCounts.Type;

/** Entries waiting for agent steps: on lines entering them, including a line that consumes an end state, and moved there by hand. */
export function queuedAgentSteps(graph: Pick<WorkflowGraph, "steps" | "lines">, { lines: counts, maybeManual }: WorkflowCounts) {
  const byLine = new Map(counts.map(({ line, tasks }) => [line, tasks]));
  const queuedOn = (line: string) => Option.getOrElse(Option.fromUndefinedOr(byLine.get(line)), () => 0);
  const manual = Option.getOrElse(maybeManual, () => []);
  return graph.steps
    .filter(({ kind }) => kind === "agent")
    .flatMap(({ id: step }) => {
      const lines = graph.lines.filter(({ to }) => "step" in to && to.step === step);
      const moved = manual.filter((queue) => queue.step === step);
      const queued = lines.reduce((sum, { id }) => sum + queuedOn(id), 0) + moved.reduce((sum, { tasks }) => sum + tasks, 0);
      return queued === 0 ? [] : [{ step, queued }];
    });
}

/** One run of a step on one task, as `workflowView:stepRuns` gives it. */
export const StepRun = pipe(
  Schema.Struct({
    task: Schema.String,
    call: Schema.Number,
    status: Schema.String,
    startedAt: Schema.Number,
    maybeEndedAt: Schema.OptionFromOptionalKey(Schema.Number),
    maybeEndState: Schema.OptionFromOptionalKey(Schema.String),
    maybeError: Schema.OptionFromOptionalKey(Schema.String),
  }),
  Schema.encodeKeys({ maybeEndedAt: "endedAt", maybeEndState: "endState", maybeError: "error" }),
);
type StepRun = typeof StepRun.Type;

/** The same with the step it ran. */
export interface RecentRun extends StepRun {
  readonly step: string;
}

/** How many runs the page lists for each workflow. */
export const RECENT_RUNS = 3;

/** The newest `count` runs of all of a workflow's steps, newest started first. */
export const newestRuns = (input: {
  readonly byStep: ReadonlyArray<{ readonly step: string; readonly runs: ReadonlyArray<StepRun> }>;
  readonly count: number;
}): ReadonlyArray<RecentRun> =>
  input.byStep
    .flatMap(({ step, runs }) => runs.map((run) => ({ ...run, step })))
    .sort((a, b) => b.startedAt - a.startedAt)
    .slice(0, input.count);

/** The part of `workflowView:stepStats` the page reads for each step. */
export const StepRunStats = pipe(
  Schema.Struct({
    calls: Schema.Number,
    running: Schema.Number,
    failed: Schema.Number,
    endStates: Schema.Array(Schema.Struct({ endState: Schema.String, runs: Schema.Number })),
    /** File writes reported by the worker, summed across runs. */
    filesWritten: Schema.Number,
    /** Distinct tasks across the step's runs. The median only uses tasks whose runs have all finished. */
    tasks: Schema.Number,
    perTask: Schema.Struct({ wallSeconds: Schema.Struct({ median: Schema.Number }) }),
    /** From when the runs counted started, for a step with more than the server counts. A server before 6.7.0 never says. */
    maybeCountedSince: Schema.OptionFromOptionalKey(Schema.Number),
  }),
  Schema.encodeKeys({ maybeCountedSince: "countedSince" }),
);
export type StepRunStats = typeof StepRunStats.Type;
type StatsByStep = ReadonlyArray<{ readonly step: string; readonly answer: StepRunStats }>;

/** The steps whose figures leave their older runs out. */
export const partlyCountedSteps = (stats: StatsByStep): ReadonlyArray<string> =>
  stats.filter(({ answer }) => Option.isSome(answer.maybeCountedSince)).map(({ step }) => step);

export interface StepRunOutputs {
  readonly step: string;
  readonly endStates: StepRunStats["endStates"];
  readonly filesWritten: number;
}

/** Recorded outcomes and file writes across the counted runs, with totals from the displayed step rows. */
export function runOutputs(stats: StatsByStep) {
  const steps: StepRunOutputs[] = [];
  let calls = 0;
  let outcomes = 0;
  let filesWritten = 0;
  for (const { step, answer } of stats) {
    const endStates = answer.endStates.filter(({ runs }) => runs > 0);
    calls += answer.calls;
    outcomes += endStates.reduce((sum, { runs }) => sum + runs, 0);
    filesWritten += answer.filesWritten;
    if (endStates.length > 0 || answer.filesWritten > 0) {
      steps.push({ step, endStates, filesWritten: answer.filesWritten });
    }
  }
  return { calls, outcomes, filesWritten, steps };
}

/** A line of a workflow's graph, as far as where it leads: from a step's end state, an event or an end state, to a step or an end state. */
export interface RunLine {
  readonly from: { readonly step: string; readonly endState: string } | { readonly event: string } | { readonly end: string };
  readonly to: { readonly step: string } | { readonly end: string };
}

/** Why runs stopped at a step: an end state whose line ends the workflow, a failure, or a run that ended with neither. */
export type StopReason = { readonly kind: "endState"; readonly endState: string } | { readonly kind: "failed" } | { readonly kind: "noEndState" };

/** One step's runs split three ways that add up to `runs`, with why the stopped ones stopped. */
export interface StepStops {
  readonly step: string;
  readonly runs: number;
  readonly running: number;
  /** Runs whose end state leads to another step, or to an end state another step takes its tasks from. */
  readonly wentOn: number;
  /** Runs that ended the workflow's work there: an end state whose line ends the workflow, or a failure. */
  readonly stopped: number;
  readonly reasons: ReadonlyArray<{ readonly reason: StopReason; readonly runs: number }>;
  /** The median wall time a task spent at this step, over the tasks whose runs there have all finished; none without such a task. */
  readonly maybeMedianSeconds: Option.Option<number>;
}

/**
 * Where a workflow's runs stopped, step by step in the graph's order: each run still running, gone on (its end state's
 * line leads to a step, or to an end state some step takes from) or stopped (its line leads to an end state nothing
 * takes from, it failed, or it ended without an end state). An end state with no line out of the step counts as stopped.
 */
export function whereRunsStopped(input: {
  readonly steps: ReadonlyArray<string>;
  readonly lines: ReadonlyArray<RunLine>;
  readonly stats: StatsByStep;
}): ReadonlyArray<StepStops> {
  const queues = new Set(input.lines.flatMap(({ from }) => ("end" in from ? [from.end] : [])));
  const goesOn = (step: string, endState: string) =>
    input.lines.some(({ from, to }) => "step" in from && from.step === step && from.endState === endState && ("step" in to || queues.has(to.end)));
  return input.steps.flatMap((step) =>
    Option.toArray(
      Option.map(
        Arr.findFirst(input.stats, (candidate) => candidate.step === step),
        ({ answer: stats }) => {
          const ended = stats.endStates.reduce((sum, { runs }) => sum + runs, 0);
          const wentOn = stats.endStates.filter(({ endState }) => goesOn(step, endState)).reduce((sum, { runs }) => sum + runs, 0);
          const withoutEndState = Math.max(0, stats.calls - stats.running - stats.failed - ended);
          const reasons: Array<{ reason: StopReason; runs: number }> = [
            ...stats.endStates
              .filter(({ endState, runs }) => runs > 0 && !goesOn(step, endState))
              .map(({ endState, runs }) => ({ reason: { kind: "endState" as const, endState }, runs })),
            ...(stats.failed > 0 ? [{ reason: { kind: "failed" as const }, runs: stats.failed }] : []),
            ...(withoutEndState > 0 ? [{ reason: { kind: "noEndState" as const }, runs: withoutEndState }] : []),
          ];
          const stopped = reasons.reduce((sum, { runs }) => sum + runs, 0);
          return {
            step,
            runs: stats.running + wentOn + stopped,
            running: stats.running,
            wentOn,
            stopped,
            reasons,
            maybeMedianSeconds: stats.tasks > 0 && stats.calls > stats.running ? Option.some(stats.perTask.wallSeconds.median) : Option.none(),
          };
        },
      ),
    ),
  );
}

/** The step where the most runs stopped, or none when no run stopped. */
export const getMostStopped = (steps: ReadonlyArray<StepStops>): Option.Option<StepStops> => {
  const most = Math.max(1, ...steps.map(({ stopped }) => stopped));
  return Arr.findFirst(steps, ({ stopped }) => stopped === most);
};
