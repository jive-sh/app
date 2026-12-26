import { Array as Arr, Option, pipe, Result, Schema } from "effect";
import { type FunctionArgs, type FunctionReference, type FunctionReturnType, makeFunctionReference } from "./convex/functions";
import { useMemo } from "react";
import { allOf, decodeRead, LiveRead, mapRead, useOrganizationQueries, useSameList } from "./liveQueries";
import { WORKFLOW_VIEW_QUERIES, WORKFLOWS_UNAVAILABLE } from "./organizationWorkflowView";
import type { Organization } from "./session";
import { newestRuns, RECENT_RUNS, StepRun, type RecentRun, type StepRunStats } from "./workflowRuns";

/**
 * Reads of a workflow made once per step of the graph it runs, live from the organization's own server: each step's
 * newest runs (`workflowView:stepRuns`), merged into the workflow's newest, and each step's run figures
 * (`workflowView:stepStats`).
 */

const StepRunsPage = Schema.Struct({ page: Schema.Array(StepRun) });
/** Null asks for the first page. */
const PaginationOptions = pipe(
  Schema.Struct({ numItems: Schema.Number, maybeCursor: Schema.OptionFromNullOr(Schema.String) }),
  Schema.encodeKeys({ maybeCursor: "cursor" }),
);
const paginationOpts = Schema.encodeSync(PaginationOptions)({ numItems: RECENT_RUNS, maybeCursor: Option.none() });

const stepRuns = makeFunctionReference<
  "query",
  { workflow: string; step: string; paginationOpts: typeof PaginationOptions.Encoded },
  typeof StepRunsPage.Encoded
>(WORKFLOW_VIEW_QUERIES.stepRuns);
const stepStats = makeFunctionReference<"query", { workflow: string; step: string; since: number }, StepRunStats>(WORKFLOW_VIEW_QUERIES.stepStats);

type Org = Pick<Organization, "name" | "convexServer">;
type StepReads<Answer> = LiveRead<ReadonlyArray<{ readonly step: string; readonly answer: Answer }>>;
interface WorkflowSteps {
  readonly workflow: string;
  /** The ids of the steps of the graph it runs, none while that isn't read yet. */
  readonly maybeSteps: Option.Option<ReadonlyArray<string>>;
}

/**
 * One query per step, followed live, answered once every step has an answer. It is loading while the steps aren't known.
 * A step's error is the read's error.
 */
function usePerStep<Query extends FunctionReference<"query">, Answer>(
  organization: Org,
  {
    maybeSteps,
    query,
    argsOf,
    decode,
  }: {
    readonly maybeSteps: Option.Option<ReadonlyArray<string>>;
    readonly query: Query;
    readonly argsOf: (step: string) => FunctionArgs<Query>;
    readonly decode: (answer: FunctionReturnType<Query>) => Result.Result<Answer, Error>;
  },
): StepReads<Answer> {
  const steps = useSameList(Option.getOrElse(maybeSteps, () => []));
  const isKnown = Option.isSome(maybeSteps);
  const reads = useOrganizationQueries(organization, {
    calls: steps.map((step) => ({ query, args: argsOf(step), cache: true })),
    unavailable: WORKFLOWS_UNAVAILABLE,
  });
  return useMemo(
    (): StepReads<Answer> =>
      isKnown ? allOf(Arr.zip(steps, reads).map(([step, read]) => mapRead(decodeRead(read, decode), (answer) => ({ step, answer })))) : LiveRead.Loading(),
    [reads, steps, isKnown, decode],
  );
}

const readRuns = Schema.decodeUnknownResult(StepRunsPage);
/** A workflow's newest runs across its steps. */
export function useRecentRuns(organization: Org, { workflow, maybeSteps }: WorkflowSteps): LiveRead<ReadonlyArray<RecentRun>> {
  const read = usePerStep(organization, { maybeSteps, query: stepRuns, argsOf: (step) => ({ workflow, step, paginationOpts }), decode: readRuns });
  return mapRead(read, (steps) => newestRuns({ byStep: steps.map(({ step, answer }) => ({ step, runs: answer.page })), count: RECENT_RUNS }));
}

const readStats = (answer: StepRunStats): Result.Result<StepRunStats, Error> => Result.succeed(answer);
/** Each step's figures over every run the server keeps. */
export const useStepRunStats = (organization: Org, { workflow, maybeSteps }: WorkflowSteps): StepReads<StepRunStats> =>
  usePerStep(organization, { maybeSteps, query: stepStats, argsOf: (step) => ({ workflow, step, since: 0 }), decode: readStats });
