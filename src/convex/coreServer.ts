import { convexUrl } from "@jive-sh/server-client";
import { ConvexReactClient } from "convex/react";
import { Effect, Option, pipe } from "effect";
import { ANSWER_LIMITS, SIGN_UP, type AnswerLimits } from "./answerLimits";
import type { ConvexCallError } from "./errors";
import { getFunctionName, type FunctionArgs, type FunctionReference, type FunctionReturnType } from "./functions";
import { clientAnswers, type LiveServer } from "./liveServer";
import { createOneTimeCalls, runCall, type MutationOptions } from "./oneTimeCalls";

/**
 * Jive's own server (@jive-sh/server). A call names its session with a `sessionToken` argument, so its connection needs
 * no token of its own and stays open with the app. Every call goes through Effect so failures are typed `ConvexCallError`s.
 */

const live = new ConvexReactClient(convexUrl);

export const JIVE = "jive";
export const coreServer: LiveServer = { name: JIVE, answers: (call) => clientAnswers(live, call, JIVE) };

/** Effect-native calls to Jive's own server, failing with typed `ConvexCallError`s, and with `CallUnanswered` past `limits`. */
export const createCoreEffects = (limits: AnswerLimits) => {
  const calls = createOneTimeCalls({ server: JIVE, url: convexUrl, limits });
  const signUpCalls = createOneTimeCalls({ server: JIVE, url: convexUrl, limits: { ...limits, actionMs: limits.runMs } });
  return {
    ...calls,
    action: <Action extends FunctionReference<"action">>(
      action: Action,
      args: FunctionArgs<Action>,
    ): Effect.Effect<FunctionReturnType<Action>, ConvexCallError> => (getFunctionName(action) === SIGN_UP ? signUpCalls : calls).action(action, args),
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
    runCall({
      server: JIVE,
      run: () =>
        live.mutation<FunctionReference<"mutation">>(input.mutation, input.args, {
          optimisticUpdate(store) {
            pipe(
              Option.fromUndefinedOr(store.getQuery<FunctionReference<"query">>(input.query, input.queryArgs)),
              Option.map((shown: FunctionReturnType<Query>) => store.setQuery<FunctionReference<"query">>(input.query, input.queryArgs, input.change(shown))),
            );
          },
        }),
      maybeFirstStep: Option.none(),
    }),
  );
