import { api } from "@jive-sh/server-client";
import { makeFunctionReference } from "convex/server";
import { Problem } from "./problem";
import { server, signedInToken } from "./session";

// Enable when the device-flow endpoints are deployed.
export const GITHUB_DEVICE_FLOW_LIVE = false;

export type GitHubDeviceRequest = {
  readonly status: "started";
  readonly requestId: string;
  readonly userCode: string;
  readonly verificationUrl: string;
  readonly expiresAt: number;
  readonly pollAfterMs: number;
};

type Refused = { readonly status: "refused"; readonly reason: string };
type Started = GitHubDeviceRequest | Refused;
type Update =
  | { readonly status: "pending"; readonly pollAfterMs: number }
  | { readonly status: "connected"; readonly account: string; readonly previousNotEnded?: string }
  | { readonly status: "denied"; readonly reason: string }
  | { readonly status: "expired" }
  | Refused;

const start = makeFunctionReference<"action", { sessionToken: string; organizationName: string }, Started>("connections:startGitHub");
const poll = makeFunctionReference<"action", { sessionToken: string; requestId: string }, Update>("connections:pollGitHub");

export async function mayConnectGitHub(organizationName: string): Promise<boolean> {
  const { organizations } = await server.query(api.connections.connectable, { sessionToken: await signedInToken(), system: "github" });
  return organizations.includes(organizationName);
}

export async function startGitHub(organizationName: string): Promise<GitHubDeviceRequest> {
  const reply = await server.action(start, { sessionToken: await signedInToken(), organizationName });
  if (reply.status === "refused") throw new Problem("Not allowed");
  const url = new URL(reply.verificationUrl);
  if (url.origin !== "https://github.com" || url.pathname !== "/login/device" || url.username !== "" || url.password !== "") throw new Problem("Invalid address");
  return reply;
}

export const pollGitHub = async (requestId: string): Promise<Update> =>
  await server.action(poll, { sessionToken: await signedInToken(), requestId });

export async function disconnectGitHub(organizationName: string): Promise<void> {
  const reply = await server.action(api.connections.disconnect, { sessionToken: await signedInToken(), system: "github", organizationName });
  if (reply.status === "refused") throw new Problem("Not allowed");
}
