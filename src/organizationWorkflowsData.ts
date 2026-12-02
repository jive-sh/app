import { api } from "@jive-sh/server-client";
import { makeFunctionReference, type FunctionReturnType } from "convex/server";
import { useLiveQuery, useLiveSession } from "./liveQueries";

export type Workflows = NonNullable<FunctionReturnType<typeof api.organizations.workflowsSnapshot>>;
export type WorkflowSummary = Extract<Workflows, { status: "read" }>["workflows"][number];

export interface WorkflowBinding {
  readonly connectionId: string;
  readonly resourceId: string;
  readonly resourceName: string;
}

export interface DeclaredResource {
  readonly name: string;
  readonly provider: string;
  readonly type: string;
  readonly connectorPresent: boolean;
  readonly binding: WorkflowBinding | null;
}

export interface CatalogWorkflow {
  readonly name: string;
  readonly resources: readonly DeclaredResource[];
}

export interface WorkflowPackage {
  readonly name: string;
  readonly npmUrl: string;
  readonly status: "pending" | "unavailable" | "ready";
  readonly version: string | null;
  readonly workflows: readonly CatalogWorkflow[];
}

const workflowCatalog = makeFunctionReference<"query", { sessionToken: string; name: string },
  { canManage: boolean; packages: readonly WorkflowPackage[] }>("organizations:workflowCatalog");

export interface InstalledWorkflowBinding {
  readonly workflow: string;
  readonly resource: string;
  readonly provider: string;
  readonly type: string;
  readonly connection: string;
  readonly instance: string;
}

type InstalledWorkflows = Extract<Workflows, { status: "read" }> & { readonly resourceBindings?: readonly InstalledWorkflowBinding[] };
const workflowSnapshot = makeFunctionReference<"query", { sessionToken: string; name: string },
  InstalledWorkflows | Extract<Workflows, { status: "unreadable" }> | null>("organizations:workflowsSnapshot");

export function useInstalledWorkflows(name: string) {
  const sessionToken = useLiveSession();
  return useLiveQuery(workflowSnapshot, sessionToken === undefined ? "skip" : { sessionToken, name });
}

export function useWorkflowCatalog({ name, enabled }: { readonly name: string; readonly enabled: boolean }) {
  const sessionToken = useLiveSession();
  return useLiveQuery(workflowCatalog, enabled && sessionToken !== undefined ? { sessionToken, name } : "skip");
}

export const workflowPrefix = "jive-agentic-workflow-";
