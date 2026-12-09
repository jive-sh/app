import type { WorkflowGraph } from "@jive-sh/workflow-platform";

/** Entries on lines entering agent steps, including a line that consumes an end state. */
export function queuedAgentSteps(graph: Pick<WorkflowGraph, "steps" | "lines">, counts: ReadonlyArray<{ readonly line: string; readonly tasks: number }>) {
  const byLine = new Map(counts.map(({ line, tasks }) => [line, tasks]));
  const steps = new Map(graph.steps.filter(({ kind }) => kind === "agent").map(({ id }) => [id, 0]));
  for (const { id, to } of graph.lines) {
    if (!("step" in to)) continue;
    const current = steps.get(to.step);
    if (current !== undefined) steps.set(to.step, current + (byLine.get(id) ?? 0));
  }
  return [...steps].flatMap(([step, queued]) => queued === 0 ? [] : [{ step, queued }]);
}

/** One run of one step on one task, as `workflowView:stepRuns` gives it, with the step it ran. */
export interface RecentRun {
  readonly step: string;
  readonly task: string;
  readonly call: number;
  readonly status: string;
  readonly startedAt: number;
  readonly endedAt?: number;
  readonly endState?: string;
  readonly error?: string;
}

/** How many runs the page lists for each workflow. */
export const RECENT_RUNS = 3;

/** The newest `count` runs of all of a workflow's steps, newest started first. */
export const newestRuns = (input: { readonly byStep: ReadonlyArray<{ readonly step: string; readonly runs: ReadonlyArray<Omit<RecentRun, "step">> }>; readonly count: number }): ReadonlyArray<RecentRun> =>
  input.byStep
    .flatMap(({ step, runs }) => runs.map((run) => ({ ...run, step })))
    .sort((a, b) => b.startedAt - a.startedAt)
    .slice(0, input.count);

/** The part of `workflowView:stepStats` the page reads for each step. */
export interface StepRunStats {
  readonly calls: number;
  readonly running: number;
  readonly failed: number;
  readonly endStates: ReadonlyArray<{ readonly endState: string; readonly runs: number }>;
  /** File writes reported by the worker, summed across runs. */
  readonly filesWritten: number;
  /** Distinct tasks across the step's runs. The median only uses tasks whose runs have all finished. */
  readonly tasks: number;
  readonly perTask: { readonly wallSeconds: { readonly median: number } };
}

export interface StepRunOutputs {
  readonly step: string;
  readonly endStates: StepRunStats["endStates"];
  readonly filesWritten: number;
}

/** Recorded outcomes and file writes across the retained runs, with totals from the displayed step rows. */
export function runOutputs(stats: ReadonlyArray<{ readonly step: string; readonly answer: StepRunStats }>) {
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
  /** The median wall time a task spent at this step, over the tasks whose runs there have all finished; absent with none. */
  readonly medianSeconds?: number;
}

/**
 * Where a workflow's runs stopped, step by step in the graph's order: each run still running, gone on (its end state's
 * line leads to a step, or to an end state some step takes from) or stopped (its line leads to an end state nothing
 * takes from, it failed, or it ended without an end state). An end state with no line out of the step counts as stopped.
 */
export function whereRunsStopped(input: {
  readonly steps: ReadonlyArray<string>;
  readonly lines: ReadonlyArray<RunLine>;
  readonly stats: ReadonlyArray<{ readonly step: string; readonly answer: StepRunStats }>;
}): ReadonlyArray<StepStops> {
  const queues = new Set(input.lines.flatMap(({ from }) => ("end" in from ? [from.end] : [])));
  const goesOn = (step: string, endState: string) => input.lines.some(({ from, to }) =>
    "step" in from && from.step === step && from.endState === endState && ("step" in to || queues.has(to.end)));
  return input.steps.flatMap((step) => {
    const stats = input.stats.find((candidate) => candidate.step === step)?.answer;
    if (stats === undefined) return [];
    const ended = stats.endStates.reduce((sum, { runs }) => sum + runs, 0);
    const wentOn = stats.endStates.filter(({ endState }) => goesOn(step, endState)).reduce((sum, { runs }) => sum + runs, 0);
    const withoutEndState = Math.max(0, stats.calls - stats.running - stats.failed - ended);
    const reasons: Array<{ reason: StopReason; runs: number }> = [
      ...stats.endStates.filter(({ endState, runs }) => runs > 0 && !goesOn(step, endState)).map(({ endState, runs }) => ({ reason: { kind: "endState" as const, endState }, runs })),
      ...(stats.failed > 0 ? [{ reason: { kind: "failed" as const }, runs: stats.failed }] : []),
      ...(withoutEndState > 0 ? [{ reason: { kind: "noEndState" as const }, runs: withoutEndState }] : []),
    ];
    const stopped = reasons.reduce((sum, { runs }) => sum + runs, 0);
    return [{
      step, runs: stats.running + wentOn + stopped, running: stats.running, wentOn, stopped, reasons,
      ...(stats.tasks > 0 && stats.calls > stats.running ? { medianSeconds: stats.perTask.wallSeconds.median } : {}),
    }];
  });
}

/** The step where the most runs stopped, or none when no run stopped. */
export const mostStopped = (steps: ReadonlyArray<StepStops>): StepStops | undefined =>
  steps.reduce<StepStops | undefined>((most, step) => (step.stopped > 0 && (most === undefined || step.stopped > most.stopped) ? step : most), undefined);
