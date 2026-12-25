import type { ConvexReactClient } from "convex/react";
import type { FunctionReference } from "convex/server";
import type { Value } from "convex/values";
import { Effect, Option, pipe, Queue, Result, Stream } from "effect";

/** An answer of a live query: its data, or the error the server answered with. */
export type Answer = Result.Result<Value, Error>;

/**
 * Subscribes to a query through Convex's client, which reconnects by itself, and gives every answer. After a
 * reconnect the client holds no answer until the server sends one again. That is no answer, so nothing is given.
 */
export const convexAnswers = ({ client, query, args }: {
  readonly client: ConvexReactClient;
  readonly query: FunctionReference<"query">;
  readonly args: Readonly<Record<string, Value>>;
}): Stream.Stream<Answer> => Stream.callback((queue) => Effect.acquireRelease(
  Effect.sync(() => {
    // Convex types arguments through a conditional TypeScript can't resolve for a query it doesn't know.
    const watch = client.watchQuery(query, args as never);
    const give = () => {
      const read = Result.try({
        try: () => Option.fromUndefinedOr<Value | undefined>(watch.localQueryResult()),
        catch: (cause) => cause instanceof Error ? cause : new Error(String(cause)),
      });
      const maybeAnswer: Option.Option<Answer> = Result.isFailure(read)
        ? Option.some(Result.fail(read.failure)) : pipe(read.success, Option.map(Result.succeed));
      if (Option.isSome(maybeAnswer)) Queue.offerUnsafe(queue, maybeAnswer.value);
    };
    const stop = watch.onUpdate(give);
    give();
    return stop;
  }),
  (stop) => Effect.sync(stop),
));
