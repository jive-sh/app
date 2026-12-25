import { makeFunctionReference } from "./convex/functions";
import { server, signedInToken } from "./session";

export type GitIdentity = {
  readonly gitUsername: string | null;
  readonly gitEmail: string | null;
};

export const gitIdentity = makeFunctionReference<"query", { sessionToken: string }, GitIdentity>("accounts:gitIdentity");
const setGitIdentity = makeFunctionReference<"mutation", { sessionToken: string } & Partial<GitIdentity>, GitIdentity>("accounts:setGitIdentity");

export const saveGitIdentity = async (changes: Partial<GitIdentity>) =>
  await server.mutation(setGitIdentity, { sessionToken: await signedInToken(), ...changes });
