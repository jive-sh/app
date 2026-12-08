/** A workflow's runs as the Workflows page lists them, apart from how they are read, so they can be tested without React Native. */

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
