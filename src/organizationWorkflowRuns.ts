import { Array as Arr, Option, pipe, Result, Schema } from "effect";
import { type FunctionArgs, type FunctionReference, type FunctionReturnType, makeFunctionReference } from "./convex/functions";
import { useMemo } from "react";
import { allOf, decodeRead, LiveRead, mapRead, useOrganizationQueries, useOrganizationReadsOnce, useSameList } from "./liveQueries";
import { WORKFLOW_VIEW_QUERIES, WORKFLOWS_UNAVAILABLE } from "./organizationWorkflowView";
import type { Organization } from "./session";
import { newestRuns, RECENT_RUNS, StepRun, StepRunStats, type RecentRun } from "./workflowRuns";

/**
 * Reads of a workflow made once per step of the graph it runs, live from the organization's own server: each step's
 * newest runs (`workflowView:stepRuns`), merged into the workflow's newest, and each step's run figures
 * (`workflowView:stepStats`), which are read once rather than followed.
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
const stepStats = makeFunctionReference<"query", { workflow: string; step: string; since: number }, typeof StepRunStats.Encoded>(
  WORKFLOW_VIEW_QUERIES.stepStats,
);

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

const readStats = Schema.decodeUnknownResult(StepRunStats);
const readKeptStats = ({ data, readAt }: { readonly data: typeof StepRunStats.Encoded; readonly readAt: number }) =>
  Result.map(readStats(data), (answer) => ({ answer, readAt }));

/** Each step's figures over every run the server keeps, or its newest when there are more than it counts, and when they were read. */
export interface StepRunStatsRead {
  readonly steps: ReadonlyArray<{ readonly step: string; readonly answer: StepRunStats }>;
  readonly readAt: number;
}

/** The figures as a page shows them: the last read, whether a new one is under way, and what starts one. */
export interface StepRunStatsReading {
  readonly read: LiveRead<StepRunStatsRead>;
  readonly isReading: boolean;
  readonly readAgain: () => void;
}

/**
 * Each step's figures over the runs the server keeps, read once when the page opens and again only when asked. They cover
 * so many runs that they barely move, while one step's read of a busy workflow can be megabytes, which a live query would
 * pay again on every change. The next launch shows the last figures saved on this device, with when they were read, until the
 * new read lands, and a new read keeps the last figures until it lands. Drawing the page again reads nothing.
 */
export function useStepRunStats(organization: Org, { workflow, maybeSteps }: WorkflowSteps): StepRunStatsReading {
  const steps = useSameList(Option.getOrElse(maybeSteps, () => []));
  const isKnown = Option.isSome(maybeSteps);
  const { reads, isReading, readAgain } = useOrganizationReadsOnce(organization, {
    calls: steps.map((step) => ({ query: stepStats, args: { workflow, step, since: 0 }, cache: true })),
    unavailable: WORKFLOWS_UNAVAILABLE,
  });
  const read = useMemo(
    (): LiveRead<StepRunStatsRead> =>
      isKnown
        ? mapRead(allOf(reads.map((each) => decodeRead(each, readKeptStats))), (kept) => ({
            steps: Arr.zip(steps, kept).map(([step, { answer }]) => ({ step, answer })),
            // Steps read at different times are as old as the oldest of them.
            readAt: kept.reduce((oldest, { readAt }) => Math.min(oldest, readAt), Date.now()),
          }))
        : LiveRead.Loading(),
    [reads, steps, isKnown],
  );
  return { read, isReading, readAgain };
}
