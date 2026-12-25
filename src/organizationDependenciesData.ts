import { useEffect, useState } from "react";
import { organizationCalls } from "./convex";
import { makeFunctionReference } from "./convex/functions";
import { hasData, LiveRead, useOrganizationQuery } from "./liveQueries";
import { CONNECTORS_UNAVAILABLE, type ConnectorGroups } from "./organizationConnectorsData";
import { Problem } from "./problem";
import type { Organization } from "./session";

/**
 * Adding a connector or a workflow package to an organization: its own server commits the package to the organization's
 * repository (`dependencies:add` there), and its pipeline deploys it. `dependencies:additions` says which additions the
 * running server was built with and which are still deploying.
 */

export type DependencyAddition = {
  readonly package: string;
  readonly kind: "connector" | "workflow";
  readonly version: string;
  readonly commit: string;
  readonly repository: string;
  readonly addedBy: string;
  readonly addedAt: number;
  readonly deployed: boolean;
};

export type DependencyCommit = Pick<DependencyAddition, "package" | "version" | "commit" | "repository">;

type AddAnswer =
  | (DependencyCommit & { readonly status: "committed" })
  | { readonly status: "needsGitHost"; readonly reason: string }
  | { readonly status: "refused"; readonly reason: string };

export type InstallAvailability = { readonly available: true } | { readonly available: false; readonly reason: string };
const checkInstallAvailability = makeFunctionReference<"action", Record<string, never>, InstallAvailability>("dependencies:installAvailability");

const checkAvailability = async (organization: Organization) =>
  await organizationCalls(organization, CONNECTORS_UNAVAILABLE).action(checkInstallAvailability, {});

export function useInstallAvailability(organization: Organization, groups: ConnectorGroups | undefined, enabled: boolean): InstallAvailability {
  const gitHosts = groups?.categories.find(({ kind }) => kind === "git-host")?.connectors ?? [];
  const pins = JSON.stringify(gitHosts.map(({ mount, connections, repositories }) => [
    mount, connections.map(({ connectionId }) => connectionId), repositories,
  ]));
  const [result, setResult] = useState<{ readonly pins: string; readonly answer: InstallAvailability }>();
  const repository = gitHosts.flatMap(({ repositories }) => repositories ?? [])[0]?.name;
  const unavailable = groups?.installBlocked ?? (repository === undefined ? "The organization’s deployment repository is unavailable."
    : `Needs a git-host account that can write to ${repository}`);
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    setResult(undefined);
    void checkAvailability(organization).then(
      (answer) => { if (active) setResult({ pins, answer }); },
      () => { if (active) setResult({ pins, answer: { available: false, reason: unavailable } }); },
    );
    return () => { active = false; };
  }, [organization.name, organization.convexServer?.url, enabled, pins, unavailable]);
  return result?.pins === pins ? result.answer : { available: false, reason: "Checking repository write access…" };
}

const add = makeFunctionReference<"action", { package: string }, AddAnswer>("dependencies:add");
const additions = makeFunctionReference<"query", Record<string, never>, { readonly status: "read"; readonly additions: ReadonlyArray<DependencyAddition> } | { readonly status: "refused"; readonly reason: string }>("dependencies:additions");

/** Commits `name` to the organization's repository; fails with a label when its server commits nothing. */
export async function addDependency(input: { readonly organization: Pick<Organization, "name" | "convexServer">; readonly name: string }): Promise<DependencyCommit> {
  const answer = await organizationCalls(input.organization, CONNECTORS_UNAVAILABLE).action(add, { package: input.name });
  if (answer.status === "needsGitHost") throw new Problem(answer.reason.startsWith("Needs a git-host account that can write to ") ? answer.reason : "Needs a git-host account that can write to the organization’s repository");
  if (answer.status === "refused") {
    const reason = answer.reason;
    if (reason.startsWith("Only an owner")) throw new Problem("Owners only");
    if (reason.startsWith("Choose one GitHub account") || reason.includes("more than one git host connection")) throw new Problem("Choose a GitHub account for this repository first");
    if (reason.includes("pipeline’s frozen install") || reason.includes("pipeline's frozen install")) throw new Problem("Lockfile preparation is unavailable");
    if (reason.includes("workflow did not return a prepared lock") || reason.includes("workflow could not be dispatched")) throw new Problem("Couldn’t prepare the lockfile");
    throw new Problem("Couldn’t add the package");
  }
  return answer;
}

/** The newest addition of each package, as the organization's server reads them. */
export function useDependencyAdditions(input: { readonly organization: Pick<Organization, "name" | "convexServer">; readonly enabled: boolean }): LiveRead<ReadonlyMap<string, DependencyAddition>> {
  const read = useOrganizationQuery(input.organization, { query: additions, args: input.enabled ? {} : "skip", unavailable: CONNECTORS_UNAVAILABLE });
  if (!hasData(read)) return read;
  if (read.data.status === "refused") return LiveRead.Failed({ error: new Problem("Not allowed") });
  const newest = new Map<string, DependencyAddition>();
  for (const addition of read.data.additions) if (!newest.has(addition.package)) newest.set(addition.package, addition);
  return { ...read, data: newest };
}
