import type { ConvexReactClient } from "convex/react";
import { Data, Effect, Option, pipe, Queue, Result, Stream } from "effect";
import { classifyConvexError, ConnectionLost, isTransientConvexFailure } from "./errors";
import type { AnyQuery } from "./functions";

/** One query and its arguments. */
export interface LiveCall {
  readonly query: AnyQuery;
  readonly args: Readonly<Record<string, unknown>>;
}

/** What a followed query hears: an answer, or why there is none. */
export type Answer = Data.TaggedEnum<{
  Answered: { readonly data: unknown };
  /** The server answered with a refusal or non-transient error, or refused the account. */
  Failed: { readonly error: Error };
  /** The server can't be used now (offline, transient Server Error, or token unreachable). Cached copies stay. */
  Unavailable: { readonly error: Error };
  /** The connection is being replaced. */
  Interrupted: {};
}>;
export const Answer = Data.taggedEnum<Answer>();

/** A Convex server whose queries can be followed, and the name its answers are saved under. */
export interface LiveServer {
  readonly name: string;
  answers(call: LiveCall): Stream.Stream<Answer>;
}

/** One answer, for code that asks once. Fails when the server answers with an error or can't be used now. */
export const readOnce = Effect.fn(function* (server: LiveServer, call: LiveCall) {
  const answer = yield* pipe(
    server.answers(call),
    Stream.filter(({ _tag }) => _tag !== "Interrupted"),
    Stream.runHead,
    Effect.map(Option.getOrElse(() => Answer.Interrupted())),
  );
  if (answer._tag === "Answered") return answer.data;
  return yield* Effect.fail(answer._tag === "Interrupted" ? new ConnectionLost() : answer.error);
});

export const toError = (cause: unknown): Error => (cause instanceof Error ? cause : new Error(String(cause)));

/**
 * Follows a query on one of Convex's clients, which reconnects by itself. After a reconnect the client holds no answer
 * until the server sends one again. That is not an answer, so nothing is given. Transient server or network faults
 * surface as `Unavailable` so cached copies survive outages instead of being evicted from disk.
 */
export const clientAnswers = (client: ConvexReactClient, { query, args }: LiveCall, serverName = "server"): Stream.Stream<Answer> =>
  Stream.callback((queue) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        const watch = client.watchQuery(query, args);
        const give = () =>
          pipe(
            Result.try((): Option.Option<unknown> => Option.fromUndefinedOr<unknown>(watch.localQueryResult())),
            Result.match({
              onFailure: (cause): Option.Option<Answer> => {
                const error = classifyConvexError(serverName, cause);
                return Option.some(isTransientConvexFailure(error) ? Answer.Unavailable({ error }) : Answer.Failed({ error }));
              },
              onSuccess: (maybeData): Option.Option<Answer> => Option.map(maybeData, (data) => Answer.Answered({ data })),
            }),
            Option.map((answer) => Queue.offerUnsafe(queue, answer)),
          );
        const stop = watch.onUpdate(give);
        give();
        return stop;
      }),
      (stop) => Effect.sync(stop),
    ),
  );
