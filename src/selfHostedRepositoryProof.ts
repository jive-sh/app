import { makeFunctionReference } from "convex/server";

type Refused = { status: "refused"; reason: string };
export type RepositoryProof = { status: "started"; proofId: string; verificationUrl: string; userCode: string; expiresAt: number; intervalMs: number };
export const startRepositoryProof = makeFunctionReference<"action",
  { sessionToken: string; name: string; resource: string; owner: string; repository: string }, RepositoryProof | Refused
>("organizations:startSelfHostedRepositoryProof");
export const pollRepositoryProof = makeFunctionReference<"action", { sessionToken: string; proofId: string },
  { status: "pending"; intervalMs: number } | { status: "recorded"; repository: { owner: string; name: string } } | Refused
>("organizations:pollSelfHostedRepositoryProof");

export function repositoryName(value: string) {
  const match = /^([a-z0-9-]+)\/([a-z0-9._-]+)$/i.exec(value.trim());
  if (match === null || match[2] === "." || match[2] === "..") return undefined;
  return { owner: match[1]!, repository: match[2]! };
}

export const githubDeviceUrl = (url: string) => url === "https://github.com/login/device" ? url : undefined;
