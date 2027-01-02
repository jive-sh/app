import { api } from "@jive-sh/server-client";
import { Option } from "effect";
import type { RequestedResource } from "./connectorResources";
import type { WaitingForConnector } from "./connectorSignIn";
import { type FunctionArgs, makeFunctionReference } from "./convex/functions";
import { type LiveRead, useDecodedRead, useLiveQuery, useSessionToken, whenSignedIn } from "./liveQueries";
import {
  decodePendingConnections,
  decodePendingOptions,
  decodeRepositoriesReply,
  filterWritableRepositories,
  getSelectableResources,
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
  getSelectableResources,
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

const requestWarningQuery = makeFunctionReference<
  "query",
  { sessionToken: string; system: string; requested: ReadonlyArray<RequestedResource> },
  { warning: string }
>("pendingGitHostConnections:request");

type StartSignInArgs = FunctionArgs<typeof api.pendingGitHostConnections.startSignIn>;
/** The same action with what the person chose, which the installed client doesn't type and an older server refuses. */
const startChosenSignInAction = makeFunctionReference<"action", StartSignInArgs & { requested: ReadonlyArray<RequestedResource> }, unknown>(
  "pendingGitHostConnections:startSignIn",
);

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

/** What a sign-in asking for some resources lets the new credential do (`pendingGitHostConnections:request`). Not asked while there are none. */
export const usePendingGitHostRequestWarning = ({
  system,
  maybeRequested,
}: {
  readonly system: string;
  readonly maybeRequested: Option.Option<ReadonlyArray<RequestedResource>>;
}): LiveRead<{ warning: string }> => {
  const maybeToken = useSessionToken();
  return useLiveQuery(
    requestWarningQuery,
    Option.match(maybeRequested, {
      onNone: () => "skip" as const,
      onSome: (requested) => whenSignedIn(maybeToken, (sessionToken) => ({ sessionToken, system, requested })),
    }),
    { cache: false },
  );
};

/**
 * Sign-in driver for `ConnectorSignIn` backed by `@jive-sh/server`'s `pendingGitHostConnections:*` actions. `sendsRequested`
 * is false for a server that takes no choice, which refuses a call that has one.
 */
export function pendingGitHostSignIn({ system, sendsRequested }: { readonly system: string; readonly sendsRequested: boolean }) {
  return {
    start: async ({ inputs, requested }: { readonly inputs: Record<string, string>; readonly requested: ReadonlyArray<RequestedResource> }) => {
      const sessionToken = await signedInToken();
      const hasInputs = Object.keys(inputs).length > 0;
      const args: StartSignInArgs = { sessionToken, system, ...(hasInputs ? { inputs } : {}) };
      return sendsRequested
        ? await server.action(startChosenSignInAction, { ...args, requested })
        : await server.action(api.pendingGitHostConnections.startSignIn, args);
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
