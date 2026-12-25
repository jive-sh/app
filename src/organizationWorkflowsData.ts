/** Jive's catalog of workflow packages an organization may add, from Jive's own server. */
import { makeFunctionReference } from "./convex/functions";
import { useLiveQuery, useLiveSession } from "./liveQueries";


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

export function useWorkflowCatalog({ name, enabled }: { readonly name: string; readonly enabled: boolean }) {
  const sessionToken = useLiveSession();
  return useLiveQuery(workflowCatalog, enabled && sessionToken !== undefined ? { sessionToken, name } : "skip");
}

export const workflowPrefix = "jive-agentic-workflow-";
