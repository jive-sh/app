import { makeFunctionReference } from "convex/server";
import { organizationServerOf, useOrganizationServerQuery, type OrganizationServerRead } from "./organizationConnectorsData";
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

const add = makeFunctionReference<"action", { package: string }, AddAnswer>("dependencies:add");
const additions = makeFunctionReference<"query", Record<string, never>, { readonly status: "read"; readonly additions: ReadonlyArray<DependencyAddition> } | { readonly status: "refused"; readonly reason: string }>("dependencies:additions");

/** Commits `name` to the organization's repository; fails with a label when its server commits nothing. */
export async function addDependency(input: { readonly organization: Pick<Organization, "name" | "convexServer">; readonly name: string }): Promise<DependencyCommit> {
  const client = organizationServerOf(input.organization);
  if (client === undefined) throw new Problem("Connectors unavailable");
  const answer = await client.action(add, { package: input.name });
  if (answer.status === "needsGitHost") throw new Problem("Needs a GitHub connection");
  if (answer.status === "refused") throw new Problem(answer.reason.startsWith("Only an owner") ? "Owners only" : "Not added");
  return answer;
}

/** The newest addition of each package, as the organization's server reads them. */
export function useDependencyAdditions(input: { readonly organization: Pick<Organization, "name" | "convexServer">; readonly enabled: boolean }): OrganizationServerRead<ReadonlyMap<string, DependencyAddition>> {
  const client = organizationServerOf(input.organization);
  const read = useOrganizationServerQuery({ client, query: additions, enabled: input.enabled });
  if (client === undefined && input.enabled) return { status: "error", error: new Problem("Connectors unavailable") };
  if (read.status !== "success") return read;
  if (read.data.status === "refused") return { status: "error", error: new Problem("Not allowed") };
  const newest = new Map<string, DependencyAddition>();
  for (const addition of read.data.additions) if (!newest.has(addition.package)) newest.set(addition.package, addition);
  return { status: "success", data: newest };
}
