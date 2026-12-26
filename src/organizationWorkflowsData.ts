/** Jive's catalog of workflow packages an organization may add, from Jive's own server. */
import { api } from "@jive-sh/server-client";
import type { FunctionReturnType } from "./convex/functions";
import { useLiveQuery, useSessionToken, whenSignedIn } from "./liveQueries";

export type WorkflowPackage = FunctionReturnType<typeof api.organizations.workflowCatalog>["packages"][number];
export type DeclaredResource = WorkflowPackage["workflows"][number]["resources"][number];
export type WorkflowBinding = Extract<DeclaredResource["binding"], object>;

export function useWorkflowCatalog({ name, enabled }: { readonly name: string; readonly enabled: boolean }) {
  const args = whenSignedIn(useSessionToken(), (sessionToken) => ({ sessionToken, name }));
  return useLiveQuery(api.organizations.workflowCatalog, enabled ? args : "skip");
}

export const workflowPrefix = "jive-agentic-workflow-";
