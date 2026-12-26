import { type FunctionReference, makeFunctionReference } from "./convex/functions";
import { useMemo } from "react";
import { allOf, LiveRead, mapRead, useOrganizationQueries } from "./liveQueries";
import { WORKFLOW_VIEW_QUERIES, WORKFLOWS_UNAVAILABLE } from "./organizationWorkflowView";
import type { Organization } from "./session";
import { newestRuns, RECENT_RUNS, type RecentRun, type StepRunStats } from "./workflowRuns";

/**
 * Reads of a workflow made once per step of the graph it runs, live from the organization's own server: each step's
 * newest runs (`workflowView:stepRuns`), merged into the workflow's newest, and each step's run figures
 * (`workflowView:stepStats`).
 */

type StepRunsPage = { readonly page: ReadonlyArray<Omit<RecentRun, "step">> };

const stepRuns = makeFunctionReference<"query", { workflow: string; step: string; paginationOpts: { numItems: number; cursor: string | null } }, StepRunsPage>(WORKFLOW_VIEW_QUERIES.stepRuns);
const stepStats = makeFunctionReference<"query", { workflow: string; step: string; since: number }, StepRunStats>(WORKFLOW_VIEW_QUERIES.stepStats);

type Org = Pick<Organization, "name" | "convexServer">;
type StepReads<Answer> = LiveRead<ReadonlyArray<{ readonly step: string; readonly answer: Answer }>>;

/**
 * One query per step, followed live, answered once every step has an answer; `steps` undefined (the graph not read yet)
 * reads as pending. A step's error is the read's error.
 */
function usePerStep<Args extends { step: string }, Answer>(organization: Org, input: {
  readonly steps: ReadonlyArray<string> | undefined;
  readonly query: FunctionReference<"query", "public", Args, Answer>;
  readonly argsOf: (step: string) => Args;
}): StepReads<Answer> {
  const { steps, query, argsOf } = input;
  const reads = useOrganizationQueries(organization, {
    calls: (steps ?? []).map((step) => ({ query, args: argsOf(step), cache: true })), unavailable: WORKFLOWS_UNAVAILABLE,
  });
  const stepsKey = steps?.join(" ");
  return useMemo((): StepReads<Answer> => {
    if (steps === undefined) return LiveRead.Loading();
    return mapRead(allOf(reads), (answers) => steps.map((step, index) => ({ step, answer: answers[index] })));
    // The steps' own names decide them, not the list a render made of them.
  }, [reads, stepsKey]);
}

/** A workflow's newest runs across its steps; `steps` are the ids of the steps of the graph it runs. */
export function useRecentRuns(organization: Org, input: { readonly workflow: string; readonly steps: ReadonlyArray<string> | undefined }): LiveRead<ReadonlyArray<RecentRun>> {
  const read = usePerStep(organization, {
    steps: input.steps,
    query: stepRuns,
    argsOf: (step) => ({ workflow: input.workflow, step, paginationOpts: { numItems: RECENT_RUNS, cursor: null } }),
  });
  return mapRead(read, (steps) => newestRuns({ byStep: steps.map(({ step, answer }) => ({ step, runs: answer.page })), count: RECENT_RUNS }));
}

/** Each step's figures over every run the server keeps. */
export function useStepRunStats(organization: Org, input: { readonly workflow: string; readonly steps: ReadonlyArray<string> | undefined }): StepReads<StepRunStats> {
  return usePerStep(organization, { steps: input.steps, query: stepStats, argsOf: (step) => ({ workflow: input.workflow, step, since: 0 }) });
}
