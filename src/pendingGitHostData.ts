import { api } from "@jive-sh/server-client";
import { Option } from "effect";
import type { RequestedResource } from "./connectorResources";
import type { WaitingForConnector } from "./connectorSignIn";
import { mayLackFunction } from "./convex/errors";
import { type FunctionArgs, makeFunctionReference } from "./convex/functions";
import { type LiveRead, useDecodedRead, useLiveQuery, useSessionToken, whenSignedIn } from "./liveQueries";
import {
  addRepositories,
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
  addRepositories,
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

type ListRepositoriesArgs = { sessionToken: string; pendingConnectionId: string };
const listPendingRepositoriesAction = makeFunctionReference<"action", ListRepositoriesArgs, typeof ListRepositoriesReplySchema.Encoded>(
  "pendingGitHostConnections:listRepositories",
);
/** The same list page by page (jive-sh/server#49). Without a cursor it answers the first page. */
const listPendingRepositoriesPageAction = makeFunctionReference<
  "action",
  ListRepositoriesArgs | (ListRepositoriesArgs & { cursor: string }),
  typeof ListRepositoriesReplySchema.Encoded
>("pendingGitHostConnections:listRepositoriesPage");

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

/**
 * Lists a page of the repositories accessible through a pending `git-host` connection, the first one without a cursor
 * (`pendingGitHostConnections:listRepositoriesPage`). A server that may lack that function is asked for its one list instead
 * (`pendingGitHostConnections:listRepositories`), which has no next page.
 */
export async function listPendingGitHostRepositories({
  pendingConnectionId,
  maybeCursor,
}: {
  readonly pendingConnectionId: string;
  readonly maybeCursor: Option.Option<string>;
}): Promise<ListPendingRepositoriesReply> {
  const args: ListRepositoriesArgs = { sessionToken: await signedInToken(), pendingConnectionId };
  try {
    const pageArgs = Option.match(maybeCursor, { onNone: () => args, onSome: (cursor) => ({ ...args, cursor }) });
    return decodeRepositoriesReply(await server.action(listPendingRepositoriesPageAction, pageArgs));
  } catch (cause) {
    // Only a server with pages gives a cursor, and the one list would pass for the last page after it.
    if (Option.isSome(maybeCursor) || !mayLackFunction(cause)) throw cause;
  }
  return decodeRepositoriesReply(await server.action(listPendingRepositoriesAction, args));
}
