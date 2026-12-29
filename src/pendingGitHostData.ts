import { api } from "@jive-sh/server-client";
import type { WaitingForConnector } from "./connectorSignIn";
import { makeFunctionReference } from "./convex/functions";
import { type LiveRead, useDecodedRead, useLiveQuery, useSessionToken, whenSignedIn } from "./liveQueries";
import {
  decodePendingConnections,
  decodePendingOptions,
  decodeRepositoriesReply,
  filterWritableRepositories,
  isMissingPendingGitHostFunction,
  isValidOrganizationSlug,
  maybeFirstOption,
  repositoryInputOf,
  suggestOrganizationName,
  unattachedPendingConnections,
  type GitHostConnectorOption,
  type ListPendingRepositoriesReply,
  type ListRepositoriesReplySchema,
  type PendingGitHostConnection,
  type PendingRepository,
} from "./pendingGitHost";
import { server } from "./server";
import { signedInToken } from "./session";

export {
  filterWritableRepositories,
  isMissingPendingGitHostFunction,
  isValidOrganizationSlug,
  maybeFirstOption,
  repositoryInputOf,
  suggestOrganizationName,
  unattachedPendingConnections,
};
export type { GitHostConnectorOption, ListPendingRepositoriesReply, PendingGitHostConnection, PendingRepository };

export const pendingGitHostOptionsQuery = api.pendingGitHostConnections.options;
export const pendingGitHostListQuery = api.pendingGitHostConnections.list;

const listPendingRepositoriesAction = makeFunctionReference<
  "action",
  { sessionToken: string; pendingConnectionId: string },
  typeof ListRepositoriesReplySchema.Encoded
>("pendingGitHostConnections:listRepositories");

/** Available `git-host` connectors for creating an organization (`pendingGitHostConnections:options`). */
export const usePendingGitHostOptions = (): LiveRead<ReadonlyArray<GitHostConnectorOption>> =>
  useDecodedRead(
    useLiveQuery(
      pendingGitHostOptionsQuery,
      whenSignedIn(useSessionToken(), (sessionToken) => ({ sessionToken })),
      { cache: false },
    ),
    decodePendingOptions,
  );

/** Signed-in account's live pending `git-host` connections (`pendingGitHostConnections:list`). */
export const usePendingGitHostConnections = (enabled = true): LiveRead<ReadonlyArray<PendingGitHostConnection>> => {
  const maybeToken = useSessionToken();
  return useDecodedRead(
    useLiveQuery(pendingGitHostListQuery, enabled ? whenSignedIn(maybeToken, (sessionToken) => ({ sessionToken })) : "skip", { cache: false }),
    decodePendingConnections,
  );
};

/** Sign-in driver for `ConnectorSignIn` backed by `@jive-sh/server`'s `pendingGitHostConnections:*` actions. */
export function pendingGitHostSignIn(system: string) {
  return {
    start: async (asked: { readonly inputs: Record<string, string> }) => {
      const sessionToken = await signedInToken();
      const hasInputs = Object.keys(asked.inputs).length > 0;
      return await server.action(api.pendingGitHostConnections.startSignIn, {
        sessionToken,
        system,
        ...(hasInputs ? { inputs: asked.inputs } : {}),
      });
    },
    poll: async ({ requestId }: WaitingForConnector) => {
      const sessionToken = await signedInToken();
      return await server.action(api.pendingGitHostConnections.pollSignIn, { sessionToken, system, requestId });
    },
  };
}

/** Lists repositories accessible through a pending `git-host` connection (`pendingGitHostConnections:listRepositories`). */
export async function listPendingGitHostRepositories(pendingConnectionId: string): Promise<ListPendingRepositoriesReply> {
  const sessionToken = await signedInToken();
  const reply = await server.action(listPendingRepositoriesAction, { sessionToken, pendingConnectionId });
  return decodeRepositoriesReply(reply);
}
