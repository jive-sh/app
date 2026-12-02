import { api } from "@jive-sh/server-client";
import { makeFunctionReference, type FunctionReturnType } from "convex/server";
import type { ConnectorConnectDeclaration, ConnectorSignInResult, WaitingForConnector } from "./connectorSignIn";
import { useLiveQuery, useLiveSession } from "./liveQueries";
import { Problem } from "./problem";
import { serverWithoutRenewal } from "./server";
import { server, signedInToken } from "./session";

export type ConnectorGroups = FunctionReturnType<typeof api.organizations.connectorGroups>;
type Group = ConnectorGroups["categories"][number];
export type Connector = Group["connectors"][number] & { readonly connect?: ConnectorConnectDeclaration | null };

export function useOrganizationConnectorGroups({ name, enabled = true }: { readonly name: string; readonly enabled?: boolean }) {
  const sessionToken = useLiveSession();
  return useLiveQuery(api.organizations.connectorGroups, enabled && sessionToken !== undefined ? { sessionToken, name } : "skip");
}

export function useConnectorIndex(kind: string | undefined) {
  const abstracts = useLiveQuery(api.packageIndex.list, { kind: "abstraction" });
  const packages = useLiveQuery(api.packageIndex.list, kind === undefined ? "skip" : { kind: "connector" });
  return { abstracts, packages };
}

type Target = { readonly organizationName: string; readonly system: string };
const start = makeFunctionReference<"action", Target & { sessionToken: string; inputs: Record<string, string> }, ConnectorSignInResult>("connections:start");
const poll = makeFunctionReference<"action", Target & { sessionToken: string; requestId: string }, ConnectorSignInResult>("connections:poll");

export function connectorSignIn(target: Target) {
  return {
    start: async (inputs: Record<string, string>) => server.action(start, { ...target, sessionToken: await signedInToken(), inputs }),
    poll: async ({ requestId }: WaitingForConnector) => serverWithoutRenewal.action(poll, { ...target, sessionToken: await signedInToken(), requestId }),
  };
}

export async function disconnectGitHub(organizationName: string): Promise<void> {
  const reply = await server.action(api.connections.disconnect, { sessionToken: await signedInToken(), system: "github", organizationName });
  if (reply.status === "refused") throw new Problem("Not allowed");
}
