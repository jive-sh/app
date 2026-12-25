import { Effect, Option, pipe } from "effect";
import { createContext, useCallback, useContext, useRef, useSyncExternalStore } from "react";
import { getOrganizationServer, liveData } from "./convex";
import { coreServer } from "./convex/coreServer";
import type { FunctionArgs, FunctionReference, FunctionReturnType } from "./convex/functions";
import { LiveRead } from "./convex/liveRead";
import type { LiveServer } from "./convex/liveServer";
import { Problem } from "./problem";
import type { Organization } from "./session";

export { allOf, dataOf, hasData, LiveRead, mapRead } from "./convex/liveRead";

/**
 * How a component reads a live query, as with Convex's own hook: the query and its arguments, answered with a
 * `LiveRead`. `convex/liveData/` keeps the subscriptions and the last answers behind it.
 */

export const LiveSession = createContext<string | undefined>(undefined);
export const useLiveSession = () => useContext(LiveSession);

export interface LiveQueryOptions {
  /** False for a secret, a sign-in request or a one-time link: kept only while shown and never saved. */
  readonly cache?: boolean;
}

export interface LiveQueryCall<Query extends FunctionReference<"query">> extends LiveQueryOptions {
  readonly query: Query;
  readonly args: FunctionArgs<Query>;
}

const sameItems = <T>(left: ReadonlyArray<T>, right: ReadonlyArray<T>) =>
  left.length === right.length && left.every((item, index) => item === right[index]);

/** The same list until one of its items changes. */
function useSameList<T>(list: ReadonlyArray<T>): ReadonlyArray<T> {
  const last = useRef(list);
  if (!sameItems(last.current, list)) last.current = list;
  return last.current;
}

/** One read for each call, in their order. None while the server isn't known. */
export function useServerQueries<Query extends FunctionReference<"query">>(
  maybeServer: Option.Option<LiveServer>,
  calls: ReadonlyArray<LiveQueryCall<Query>>,
): ReadonlyArray<LiveRead<FunctionReturnType<Query>>> {
  // Deleting every copy ends the queries held here, so ask for them again.
  useSyncExternalStore(liveData.onForgotten, liveData.generation, liveData.generation);
  const queries = useSameList(Option.match(maybeServer, {
    onNone: () => [],
    onSome: (server) => calls.map(({ query, args, cache = true }: LiveQueryCall<Query>) => {
      return Effect.runSync(Effect.gen(() => liveData.query({ server, query, args, cache })));
    }),
  }));
  const subscribe = useCallback((changed: () => void) => {
    const stops = queries.map((query) => query.subscribe(changed));
    return () => { for (const stop of stops) stop(); };
  }, [queries]);
  const last = useRef<ReadonlyArray<LiveRead<FunctionReturnType<Query>>>>([]);
  const snapshot = () => {
    const reads = queries.map((query) => query.read());
    if (!sameItems(last.current, reads)) last.current = reads;
    return last.current;
  };
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}

/** The read of a query that was asked for. One that was skipped is still loading. */
const firstOf = <T>([read]: ReadonlyArray<LiveRead<T>>): LiveRead<T> => pipe(Option.fromUndefinedOr(read), Option.getOrElse(() => LiveRead.Loading()));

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
  options?: LiveQueryOptions,
): LiveRead<FunctionReturnType<Query>> {
  return firstOf(useLiveQueries(args === "skip" ? [] : [{ query, args, ...options }]));
}

type OrganizationAddress = Pick<Organization, "name" | "convexServer">;

/** Several calls to an organization's own server. Without a server each reads as an error labelled `unavailable`. */
export function useOrganizationQueries<Query extends FunctionReference<"query">>(organization: OrganizationAddress, { calls, unavailable }: {
  readonly calls: ReadonlyArray<LiveQueryCall<Query>>;
  readonly unavailable: string;
}): ReadonlyArray<LiveRead<FunctionReturnType<Query>>> {
  const maybeServer = getOrganizationServer(organization);
  const reads = useServerQueries(maybeServer, calls);
  return Option.isSome(maybeServer) ? reads : calls.map(() => LiveRead.Failed({ error: new Problem(unavailable) }));
}

/** A live query of the organization's own server. */
export function useOrganizationQuery<Query extends FunctionReference<"query">>(organization: OrganizationAddress, { query, args, unavailable, ...options }: LiveQueryOptions & {
  readonly query: Query;
  readonly args: FunctionArgs<Query> | "skip";
  readonly unavailable: string;
}): LiveRead<FunctionReturnType<Query>> {
  return firstOf(useOrganizationQueries(organization, { calls: args === "skip" ? [] : [{ query, args, ...options }], unavailable }));
}
