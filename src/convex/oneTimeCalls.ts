import { ConvexHttpClient } from "convex/browser";
import { Effect, Option } from "effect";
import { fetchWithin, NoAnswerInTime } from "../fetchWithin";
import { getFirstStep, type AnswerLimits } from "./answerLimits";
import { CallUnanswered, classifyConvexError, type ConvexCallError } from "./errors";
import { getFunctionName, type FunctionArgs, type FunctionReference, type FunctionReturnType } from "./functions";

export interface MutationOptions {
  /** Whether it is sent at once, beside the mutations waiting their turn. */
  readonly skipQueue: boolean;
}

/** Runs one call to `server`, failing with a typed `ConvexCallError`. `maybeFirstStep` is as `CallUnanswered` has it. */
export const runCall = <A>({
  server,
  run,
  maybeFirstStep,
}: {
  readonly server: string;
  readonly run: () => Promise<A>;
  readonly maybeFirstStep: Option.Option<string>;
}): Effect.Effect<A, ConvexCallError> =>
  Effect.tryPromise({
    try: run,
    catch: (cause) => (cause instanceof NoAnswerInTime ? new CallUnanswered({ server, maybeFirstStep }) : classifyConvexError(server, cause)),
  });

/** What Convex's client fetches with. Its addresses name the kind of function they call. */
const fetchForConvex = ({ runMs, actionMs }: AnswerLimits) =>
  Object.assign(
    (...request: Parameters<typeof fetch>) => fetchWithin({ limitMs: String(request[0]).endsWith("/api/action") ? actionMs : runMs, request }),
    // Bun's types ask for it, and Convex never calls it.
    { preconnect: () => {} },
  );

/**
 * One request each to the Convex server at `url`, over HTTP. Every answer is the server's own at that moment, and a call
 * without one fails with `CallUnanswered` past `limits` instead of waiting for a connection to come back.
 */
export const createOneTimeCalls = ({ server, url, limits }: { readonly server: string; readonly url: string; readonly limits: AnswerLimits }) => {
  const http = new ConvexHttpClient(url, { fetch: fetchForConvex(limits) });
  return {
    query: <Query extends FunctionReference<"query">>(query: Query, args: FunctionArgs<Query>): Effect.Effect<FunctionReturnType<Query>, ConvexCallError> =>
      runCall({ server, run: () => http.query<FunctionReference<"query">>(query, args), maybeFirstStep: Option.none() }),
    mutation: <Mutation extends FunctionReference<"mutation">>(
      mutation: Mutation,
      args: FunctionArgs<Mutation>,
      options: MutationOptions,
    ): Effect.Effect<FunctionReturnType<Mutation>, ConvexCallError> =>
      runCall({
        server,
        run: () => http.mutation<FunctionReference<"mutation">>(mutation, args, options),
        maybeFirstStep: getFirstStep(getFunctionName(mutation)),
      }),
    action: <Action extends FunctionReference<"action">>(
      action: Action,
      args: FunctionArgs<Action>,
    ): Effect.Effect<FunctionReturnType<Action>, ConvexCallError> =>
      runCall({ server, run: () => http.action<FunctionReference<"action">>(action, args), maybeFirstStep: getFirstStep(getFunctionName(action)) }),
  };
};
