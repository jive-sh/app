import { type FunctionReference, makeFunctionReference } from "convex/server";
import { useEffect, useState } from "react";
import { organizationServerOf, type OrganizationServerRead } from "./organizationConnectorsData";
import { WORKFLOW_VIEW_QUERIES } from "./organizationWorkflowView";
import { Problem } from "./problem";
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

/**
 * One query per step, followed live, answered once every step has an answer; `steps` undefined (the graph not read yet)
 * reads as pending. A step's error is the read's error.
 */
function usePerStep<Args extends Record<string, unknown>, Answer>(organization: Org, input: {
  readonly workflow: string;
  readonly steps: ReadonlyArray<string> | undefined;
  readonly query: FunctionReference<"query", "public", Args, Answer>;
  readonly argsOf: (step: string) => Args;
}): OrganizationServerRead<ReadonlyArray<{ readonly step: string; readonly answer: Answer }>> {
  const client = organizationServerOf(organization);
  const [read, setRead] = useState<OrganizationServerRead<ReadonlyArray<{ readonly step: string; readonly answer: Answer }>>>({ status: "pending" });
  const stepsKey = input.steps === undefined ? undefined : input.steps.join(" ");

  useEffect(() => {
    if (client === undefined) return setRead({ status: "error", error: new Problem("Workflows unavailable") });
    if (stepsKey === undefined) return setRead({ status: "pending" });
    const steps = stepsKey === "" ? [] : stepsKey.split(" ");
    // Convex types arguments through a conditional TypeScript can't resolve for a generic query; the query's own type fixed them already.
    const query = input.query as FunctionReference<"query", "public", Record<string, unknown>, Answer>;
    const watches = steps.map((step) => ({ step, watch: client.watchQuery(query, input.argsOf(step)) }));
    const gather = () => {
      const answers: Array<{ step: string; answer: Answer }> = [];
      for (const { step, watch } of watches) {
        let answer: Answer | undefined;
        try {
          answer = watch.localQueryResult();
        } catch (cause) {
          return setRead({ status: "error", error: cause instanceof Error ? cause : new Problem(String(cause)) });
        }
        if (answer === undefined) return setRead({ status: "pending" });
        answers.push({ step, answer });
      }
      setRead({ status: "success", data: answers });
    };
    const stops = watches.map(({ watch }) => watch.onUpdate(gather));
    gather();
    return () => { for (const stop of stops) stop(); };
    // The arguments are a function of the workflow and the step, so the workflow and the steps decide them.
  }, [client, input.workflow, stepsKey]);

  return read;
}

/** A workflow's newest runs across its steps; `steps` are the ids of the steps of the graph it runs. */
export function useRecentRuns(organization: Org, input: { readonly workflow: string; readonly steps: ReadonlyArray<string> | undefined }): OrganizationServerRead<ReadonlyArray<RecentRun>> {
  const read = usePerStep(organization, {
    ...input,
    query: stepRuns,
    argsOf: (step) => ({ workflow: input.workflow, step, paginationOpts: { numItems: RECENT_RUNS, cursor: null } }),
  });
  return read.status !== "success" ? read
    : { status: "success", data: newestRuns({ byStep: read.data.map(({ step, answer }) => ({ step, runs: answer.page })), count: RECENT_RUNS }) };
}

/** Each step's figures over every run the server keeps. */
export function useStepRunStats(organization: Org, input: { readonly workflow: string; readonly steps: ReadonlyArray<string> | undefined }): OrganizationServerRead<ReadonlyArray<{ readonly step: string; readonly answer: StepRunStats }>> {
  return usePerStep(organization, { ...input, query: stepStats, argsOf: (step) => ({ workflow: input.workflow, step, since: 0 }) });
}
