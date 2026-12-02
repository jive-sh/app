import { convexUrl } from "@jive-sh/server-client";
import { ConvexReactClient, useQuery_experimental as useQuery } from "convex/react";
import type { FunctionArgs, FunctionReference } from "convex/server";
import { createContext, useContext, useEffect } from "react";
import { isSessionEnded } from "./problem";
import { endSession } from "./sessionState";

export const liveClient = new ConvexReactClient(convexUrl);
export const LiveSession = createContext<string | undefined>(undefined);
export const useLiveSession = () => useContext(LiveSession);

export function useLiveQuery<Query extends FunctionReference<"query">>(
  query: Query,
  args: FunctionArgs<Query> | "skip",
) {
  const result = useQuery({ query, args });
  const token = args === "skip" ? undefined : args.sessionToken;
  useLiveSessionError(typeof token === "string" ? token : undefined, result.status === "error" ? result.error : undefined);
  return result;
}

export function useLiveSessionError(token: string | undefined, error: Error | undefined): void {
  useEffect(() => {
    if (token !== undefined && isSessionEnded(error)) void endSession(token);
  }, [token, error]);
}
