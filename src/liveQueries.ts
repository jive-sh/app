import { Array as Arr, Effect, Option, type Result } from "effect";
import { createContext, useCallback, useContext, useMemo, useRef, useSyncExternalStore } from "react";
import { getOrganizationServer, liveData } from "./convex";
import { coreServer } from "./convex/coreServer";
import type { FunctionArgs, FunctionReference, FunctionReturnType } from "./convex/functions";
import { decodeRead, LiveRead, mapRead } from "./convex/liveRead";
import type { LiveServer } from "./convex/liveServer";
import { Problem } from "./problem";
import type { Organization } from "./session";

export { allOf, dataOf, decodeRead, hasData, LiveRead, mapRead } from "./convex/liveRead";

/**
 * How a component reads a live query, as with Convex's own hook: the query and its arguments, answered with a
 * `LiveRead`. `convex/liveData/` keeps the subscriptions and the last answers behind it.
 */

/** The signed-in session's token, none signed out. Its provider gives the same Option until the token changes. */
export const LiveSession = createContext(Option.none<string>());
export const useSessionToken = () => useContext(LiveSession);

/** What a query is asked with once someone is signed in. It is skipped before that. */
export const whenSignedIn = <Args>(maybeToken: Option.Option<string>, argsOf: (sessionToken: string) => Args): Args | "skip" =>
  Option.match(maybeToken, { onNone: () => "skip" as const, onSome: argsOf });

export interface LiveQueryOptions {
  /** False for a secret, a sign-in request or a one-time link: kept only while shown and never saved. */
  readonly cache: boolean;
}
const KEPT: LiveQueryOptions = { cache: true };

export interface LiveQueryCall<Query extends FunctionReference<"query">> extends LiveQueryOptions {
  readonly query: Query;
  readonly args: FunctionArgs<Query>;
}

const sameItems = <T>(left: ReadonlyArray<T>, right: ReadonlyArray<T>) =>
  left.length === right.length && Arr.zip(left, right).every(([one, other]) => one === other);

/** The same list until one of its items changes. */
export function useSameList<T>(list: ReadonlyArray<T>): ReadonlyArray<T> {
  const last = useRef(list);
  if (!sameItems(last.current, list)) last.current = list;
  return last.current;
}

/** A query and the server it is asked of. */
export interface ServerQueryCall<Query extends FunctionReference<"query">> extends LiveQueryCall<Query> {
  readonly server: LiveServer;
}

/** One read for each call, in their order, whichever servers they go to. */
export function useQueriesOfServers<Query extends FunctionReference<"query">>(
  calls: ReadonlyArray<ServerQueryCall<Query>>,
): ReadonlyArray<LiveRead<FunctionReturnType<Query>>> {
  // Deleting every copy ends the queries held here, so ask for them again.
  useSyncExternalStore(liveData.onForgotten, liveData.generation, liveData.generation);
  const queries = useSameList(calls.map(({ server, query, args, cache }) => Effect.runSync(Effect.gen(() => liveData.query({ server, query, args, cache })))));
  const subscribe = useCallback(
    (changed: () => void) => {
      const stops = queries.map((query) => query.subscribe(changed));
      return () => {
        for (const stop of stops) stop();
      };
    },
    [queries],
  );
  const last = useRef<ReadonlyArray<LiveRead<FunctionReturnType<Query>>>>([]);
  const snapshot = () => {
    const reads = queries.map((query) => query.read());
    if (!sameItems(last.current, reads)) last.current = reads;
    return last.current;
  };
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}

/** One read for each call, in their order. None while the server isn't known. */
export const useServerQueries = <Query extends FunctionReference<"query">>(
  maybeServer: Option.Option<LiveServer>,
  calls: ReadonlyArray<LiveQueryCall<Query>>,
): ReadonlyArray<LiveRead<FunctionReturnType<Query>>> =>
  useQueriesOfServers(Option.match(maybeServer, { onNone: () => [], onSome: (server) => calls.map((call) => ({ ...call, server })) }));

/** The read of a query that was asked for. One that was skipped is still loading. */
const firstOf = <T>(reads: ReadonlyArray<LiveRead<T>>): LiveRead<T> => Option.getOrElse(Arr.head(reads), () => LiveRead.Loading());

/** One read. Loading while the server isn't known. */
export const useServerQuery = <Query extends FunctionReference<"query">>(maybeServer: Option.Option<LiveServer>, call: LiveQueryCall<Query>) =>
  firstOf(useServerQueries(maybeServer, [call]));

export function useLiveQueries<Query extends FunctionReference<"query">>(calls: ReadonlyArray<LiveQueryCall<Query>>) {
  return useServerQueries(Option.some(coreServer), calls);
}

/** A live query of Jive's own server. */
export function useLiveQuery<Query extends FunctionReference<"query">>(
  query: Query,
  args: FunctionArgs<Query> | "skip",
  { cache }: LiveQueryOptions = KEPT,
): LiveRead<FunctionReturnType<Query>> {
  return firstOf(useLiveQueries(args === "skip" ? [] : [{ query, args, cache }]));
}

/** The same reads of what `change` makes of their data, once for each answer. What it throws is thrown while the page is drawn. */
export const useMappedReads = <T, U>(reads: ReadonlyArray<LiveRead<T>>, change: (data: T) => U): ReadonlyArray<LiveRead<U>> =>
  useMemo(() => reads.map((read) => mapRead(read, change)), [reads, change]);

/** The same for one read. */
export const useMappedRead = <T, U>(read: LiveRead<T>, change: (data: T) => U): LiveRead<U> => useMemo(() => mapRead(read, change), [read, change]);

/** The read with its data decoded, once for each answer. */
export const useDecodedRead = <T, U>(read: LiveRead<T>, decode: (data: T) => Result.Result<U, Error>): LiveRead<U> =>
  useMemo(() => decodeRead(read, decode), [read, decode]);

type OrganizationAddress = Pick<Organization, "name" | "convexServer">;

/** Several calls to an organization's own server. Without a server each reads as `unavailable`. */
export function useOrganizationQueries<Query extends FunctionReference<"query">>(
  organization: OrganizationAddress,
  {
    calls,
    unavailable,
  }: {
    readonly calls: ReadonlyArray<LiveQueryCall<Query>>;
    readonly unavailable: Problem;
  },
): ReadonlyArray<LiveRead<FunctionReturnType<Query>>> {
  const maybeServer = getOrganizationServer(organization);
  const reads = useServerQueries(maybeServer, calls);
  return Option.isSome(maybeServer) ? reads : calls.map(() => LiveRead.Failed({ error: unavailable }));
}

/** What a page shows of reads made once (`ILiveData.readOnce`): each read's kept answer, whether any is under way, and what reads them all again. */
export interface OnceReads<Answer> {
  readonly reads: ReadonlyArray<LiveRead<{ readonly data: Answer; readonly readAt: number }>>;
  readonly isReading: boolean;
  readonly readAgain: () => void;
}

/** Calls to an organization's own server read once while they are shown, not followed. Without a server each reads as `unavailable`. */
export function useOrganizationReadsOnce<Query extends FunctionReference<"query">>(
  organization: OrganizationAddress,
  {
    calls,
    unavailable,
  }: {
    readonly calls: ReadonlyArray<LiveQueryCall<Query>>;
    readonly unavailable: Problem;
  },
): OnceReads<FunctionReturnType<Query>> {
  const maybeServer = getOrganizationServer(organization);
  useSyncExternalStore(liveData.onForgotten, liveData.generation, liveData.generation);
  const queries = useSameList(
    Option.match(maybeServer, {
      onNone: () => [],
      onSome: (server) => calls.map(({ query, args, cache }) => Effect.runSync(Effect.gen(() => liveData.readOnce({ server, query, args, cache })))),
    }),
  );
  const subscribe = useCallback(
    (changed: () => void) => {
      const stops = queries.map((query) => query.subscribe(changed));
      return () => {
        for (const stop of stops) stop();
      };
    },
    [queries],
  );
  const last = useRef<Pick<OnceReads<FunctionReturnType<Query>>, "reads" | "isReading">>({ reads: [], isReading: false });
  const snapshot = () => {
    const reads = queries.map((query) => query.read());
    const isReading = queries.some((query) => query.isReading());
    if (!sameItems(last.current.reads, reads) || last.current.isReading !== isReading) last.current = { reads, isReading };
    return last.current;
  };
  const shown = useSyncExternalStore(subscribe, snapshot, snapshot);
  const readAgain = useCallback(() => {
    for (const query of queries) query.readAgain();
  }, [queries]);
  return Option.isSome(maybeServer)
    ? { reads: shown.reads, isReading: shown.isReading, readAgain }
    : { reads: calls.map(() => LiveRead.Failed({ error: unavailable })), isReading: false, readAgain };
}

/** A live query of the organization's own server. */
export function useOrganizationQuery<Query extends FunctionReference<"query">>(
  organization: OrganizationAddress,
  {
    query,
    args,
    unavailable,
  }: {
    readonly query: Query;
    readonly args: FunctionArgs<Query> | "skip";
    readonly unavailable: Problem;
  },
  { cache }: LiveQueryOptions = KEPT,
): LiveRead<FunctionReturnType<Query>> {
  return firstOf(useOrganizationQueries(organization, { calls: args === "skip" ? [] : [{ query, args, cache }], unavailable }));
}
