import { ConvexClient } from "convex/browser";
import { Effect, Option, pipe, Stream } from "effect";
import type { AnyQuery, FunctionArgs, FunctionReturnType } from "./functions";
import { Answer, type LiveServer } from "./liveServer";

/**
 * The client the workflow platform's diagram asks for, which must be one of Convex's own. It is disabled, so it opens no
 * connection, and its reads follow the queries of `server`.
 */
export class DiagramClient extends ConvexClient {
  constructor({ url, server, onClose }: { readonly url: string; readonly server: LiveServer; readonly onClose: () => void }) {
    super(url, { disabled: true });
    this.server = server;
    this.onClose = onClose;
  }
  private readonly server: LiveServer;
  private readonly onClose: () => void;

  override onUpdate<Query extends AnyQuery>(
    query: Query, args: FunctionArgs<Query>, callback: (result: FunctionReturnType<Query>) => unknown, onError: (error: Error) => unknown = () => {},
  ) {
    const following = Effect.runFork(Stream.runForEach(this.server.answers({ query, args }), Answer.$match({
      Answered: ({ data }) => Effect.sync(() => { callback(data as FunctionReturnType<Query>); }),
      Failed: ({ error }) => Effect.sync(() => { onError(error); }),
      // The diagram keeps its last readings until the server can be read again.
      Unavailable: () => Effect.void,
      Interrupted: () => Effect.void,
    })));
    const stop = () => following.interruptUnsafe();
    return Object.assign(stop, super.onUpdate(query, args, callback), { unsubscribe: stop });
  }

  override query<Query extends AnyQuery>(query: Query, args: FunctionArgs<Query>): Promise<Awaited<FunctionReturnType<Query>>> {
    return Effect.runPromise(pipe(
      this.server.answers({ query, args }),
      Stream.filter(({ _tag }) => _tag !== "Interrupted"),
      Stream.runHead,
      Effect.map(Option.getOrElse(() => Answer.Interrupted())),
      Effect.flatMap((answer) => answer._tag === "Answered" ? Effect.succeed(answer.data as Awaited<FunctionReturnType<Query>>)
        : Effect.fail(answer._tag === "Interrupted" ? new Error("The connection was closed") : answer.error)),
    ));
  }

  override async close() {
    this.onClose();
  }
}
