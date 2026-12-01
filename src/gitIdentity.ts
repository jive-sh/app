import { makeFunctionReference } from "convex/server";
import { server, signedInToken } from "./session";

export type GitIdentity = {
  readonly gitUsername: string | null;
  readonly gitEmail: string | null;
};

const gitIdentity = makeFunctionReference<"query", { sessionToken: string }, GitIdentity>("accounts:gitIdentity");
const setGitIdentity = makeFunctionReference<"mutation", { sessionToken: string } & Partial<GitIdentity>, GitIdentity>("accounts:setGitIdentity");

export const loadGitIdentity = async () => await server.query(gitIdentity, { sessionToken: await signedInToken() });

export const saveGitIdentity = async (changes: Partial<GitIdentity>) =>
  await server.mutation(setGitIdentity, { sessionToken: await signedInToken(), ...changes });
