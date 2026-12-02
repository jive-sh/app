import { api } from "@jive-sh/server-client";
import { makeFunctionReference } from "convex/server";
import type { ConnectorSignInResult, WaitingForConnector } from "./connectorSignIn";
import { Problem } from "./problem";
import { serverWithoutRenewal } from "./server";
import { server, signedInToken } from "./session";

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
