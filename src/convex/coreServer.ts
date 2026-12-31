import { convexUrl } from "@jive-sh/server-client";
import { ConvexHttpClient } from "convex/browser";
import { ConvexReactClient } from "convex/react";
import { Effect, Option, pipe } from "effect";
import { fetchWithin, NoAnswerInTime } from "../fetchWithin";
import { ANSWER_LIMITS, getFirstStep, SIGN_UP, type AnswerLimits } from "./answerLimits";
import { CallUnanswered, classifyConvexError, type ConvexCallError } from "./errors";
import { getFunctionName, type FunctionArgs, type FunctionReference, type FunctionReturnType } from "./functions";
import { clientAnswers, type LiveServer } from "./liveServer";

/**
 * Jive's own server (@jive-sh/server). A call names its session with a `sessionToken` argument, so its connection needs
 * no token of its own and stays open with the app. Every call goes through Effect so failures are typed `ConvexCallError`s.
 */

const live = new ConvexReactClient(convexUrl);

export const JIVE = "jive";
export const coreServer: LiveServer = { name: JIVE, answers: (call) => clientAnswers(live, call, JIVE) };

export interface MutationOptions {
  /** Whether it is sent at once, beside the mutations waiting their turn. */
  readonly skipQueue: boolean;
}

const runCoreCall = <A>(run: () => Promise<A>, maybeFirstStep: Option.Option<string> = Option.none()): Effect.Effect<A, ConvexCallError> =>
  Effect.tryPromise({
    try: run,
    catch: (cause) => (cause instanceof NoAnswerInTime ? new CallUnanswered({ server: JIVE, maybeFirstStep }) : classifyConvexError(JIVE, cause)),
  });

/** What Convex's client fetches with. Its addresses name the kind of function they call. */
const fetchForConvex = ({ runMs, actionMs }: AnswerLimits) =>
  Object.assign(
    (...request: Parameters<typeof fetch>) => fetchWithin({ limitMs: String(request[0]).endsWith("/api/action") ? actionMs : runMs, request }),
    // Bun's types ask for it, and Convex never calls it.
    { preconnect: () => {} },
  );

/** Effect-native calls to Jive's own server, failing with typed `ConvexCallError`s, and with `CallUnanswered` past `limits`. */
export const createCoreEffects = (limits: AnswerLimits) => {
  const http = new ConvexHttpClient(convexUrl, { fetch: fetchForConvex(limits) });
  const signUpHttp = new ConvexHttpClient(convexUrl, { fetch: fetchForConvex({ ...limits, actionMs: limits.runMs }) });
  return {
    query: <Query extends FunctionReference<"query">>(query: Query, args: FunctionArgs<Query>): Effect.Effect<FunctionReturnType<Query>, ConvexCallError> =>
      runCoreCall(() => http.query<FunctionReference<"query">>(query, args)),
    mutation: <Mutation extends FunctionReference<"mutation">>(
      mutation: Mutation,
      args: FunctionArgs<Mutation>,
      options: MutationOptions,
    ): Effect.Effect<FunctionReturnType<Mutation>, ConvexCallError> =>
      runCoreCall(() => http.mutation<FunctionReference<"mutation">>(mutation, args, options), getFirstStep(getFunctionName(mutation))),
    action: <Action extends FunctionReference<"action">>(
      action: Action,
      args: FunctionArgs<Action>,
    ): Effect.Effect<FunctionReturnType<Action>, ConvexCallError> => {
      const name = getFunctionName(action);
      return runCoreCall(() => (name === SIGN_UP ? signUpHttp : http).action<FunctionReference<"action">>(action, args), getFirstStep(name));
    },
  };
};
export const coreEffects = createCoreEffects(ANSWER_LIMITS);

/** One request each. The app calls these through `server.ts`, which watches for an ended session. */
export const coreCalls = {
  query: <Query extends FunctionReference<"query">>(query: Query, args: FunctionArgs<Query>): Promise<FunctionReturnType<Query>> =>
    Effect.runPromise(coreEffects.query(query, args)),
  mutation: <Mutation extends FunctionReference<"mutation">>(
    mutation: Mutation,
    args: FunctionArgs<Mutation>,
    options: MutationOptions,
  ): Promise<FunctionReturnType<Mutation>> => Effect.runPromise(coreEffects.mutation(mutation, args, options)),
  action: <Action extends FunctionReference<"action">>(action: Action, args: FunctionArgs<Action>): Promise<FunctionReturnType<Action>> =>
    Effect.runPromise(coreEffects.action(action, args)),
};

/** Runs a mutation, and until it is answered shows `change` in every reader of `query`. */
export const mutateShowing = <Mutation extends FunctionReference<"mutation">, Query extends FunctionReference<"query">>(input: {
  readonly mutation: Mutation;
  readonly args: FunctionArgs<Mutation>;
  readonly query: Query;
  readonly queryArgs: FunctionArgs<Query>;
  readonly change: (shown: FunctionReturnType<Query>) => FunctionReturnType<Query>;
}): Promise<FunctionReturnType<Mutation>> =>
  Effect.runPromise(
    runCoreCall(() =>
      live.mutation<FunctionReference<"mutation">>(input.mutation, input.args, {
        optimisticUpdate(store) {
          pipe(
            Option.fromUndefinedOr(store.getQuery<FunctionReference<"query">>(input.query, input.queryArgs)),
            Option.map((shown: FunctionReturnType<Query>) => store.setQuery<FunctionReference<"query">>(input.query, input.queryArgs, input.change(shown))),
          );
        },
      }),
    ),
  );
