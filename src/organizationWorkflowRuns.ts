import { makeFunctionReference } from "convex/server";
import { useEffect, useState } from "react";
import { organizationServerOf, type OrganizationServerRead } from "./organizationConnectorsData";
import { WORKFLOW_VIEW_QUERIES } from "./organizationWorkflowView";
import { Problem } from "./problem";
import type { Organization } from "./session";
import { newestRuns, RECENT_RUNS, type RecentRun } from "./workflowRuns";

/**
 * A workflow's newest runs, read live from the organization's own server: one `workflowView:stepRuns` read per step of
 * the graph it runs, each step's newest first, merged into the workflow's newest first.
 */

type StepRunsPage = { readonly page: ReadonlyArray<Omit<RecentRun, "step">> };

const stepRuns = makeFunctionReference<"query", { workflow: string; step: string; paginationOpts: { numItems: number; cursor: string | null } }, StepRunsPage>(WORKFLOW_VIEW_QUERIES.stepRuns);

/** `steps` are the ids of the steps of the graph the workflow runs; none yet reads as pending. */
export function useRecentRuns(organization: Pick<Organization, "name" | "convexServer">, input: { readonly workflow: string; readonly steps: ReadonlyArray<string> | undefined }): OrganizationServerRead<ReadonlyArray<RecentRun>> {
  const client = organizationServerOf(organization);
  const [read, setRead] = useState<OrganizationServerRead<ReadonlyArray<RecentRun>>>({ status: "pending" });
  const stepsKey = input.steps === undefined ? undefined : input.steps.join(" ");

  useEffect(() => {
    if (client === undefined) return setRead({ status: "error", error: new Problem("Workflows unavailable") });
    if (stepsKey === undefined) return setRead({ status: "pending" });
    const steps = stepsKey === "" ? [] : stepsKey.split(" ");
    const watches = steps.map((step) => ({
      step,
      watch: client.watchQuery(stepRuns, { workflow: input.workflow, step, paginationOpts: { numItems: RECENT_RUNS, cursor: null } }),
    }));
    const gather = () => {
      const byStep: Array<{ step: string; runs: StepRunsPage["page"] }> = [];
      for (const { step, watch } of watches) {
        let result: StepRunsPage | undefined;
        try {
          result = watch.localQueryResult();
        } catch (cause) {
          return setRead({ status: "error", error: cause instanceof Error ? cause : new Problem(String(cause)) });
        }
        if (result === undefined) return setRead({ status: "pending" });
        byStep.push({ step, runs: result.page });
      }
      setRead({ status: "success", data: newestRuns({ byStep, count: RECENT_RUNS }) });
    };
    const stops = watches.map(({ watch }) => watch.onUpdate(gather));
    gather();
    return () => { for (const stop of stops) stop(); };
  }, [client, input.workflow, stepsKey]);

  return read;
}
