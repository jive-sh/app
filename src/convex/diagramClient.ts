import { ConvexClient } from "convex/browser";
import { Data, Effect, Stream } from "effect";
import { formatFailure } from "../problem";
import type { AnyQuery, FunctionArgs, FunctionReturnType } from "./functions";
import { Answer, readOnce, type LiveServer } from "./liveServer";

/** Expo passes the session to the diagram as JSON. */
export type DiagramSession = Data.TaggedEnum<{
  SignedIn: { readonly sessionToken: string };
  SignedOut: {};
}>;
export const DiagramSession = Data.taggedEnum<DiagramSession>();

const DIAGRAM_WHAT_FAILED = "Couldn’t load workflow details.";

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
    query: Query,
    args: FunctionArgs<Query>,
    callback: (result: FunctionReturnType<Query>) => unknown,
    onError: (error: Error) => unknown = () => {},
  ) {
    const following = Effect.runFork(
      Stream.runForEach(
        this.server.answers({ query, args }),
        Answer.$match({
          Answered: ({ data }) =>
            Effect.sync(() => {
              callback(data);
            }),
          Failed: ({ error }) =>
            Effect.sync(() => {
              onError(new Error(formatFailure(error, DIAGRAM_WHAT_FAILED)));
            }),
          // The diagram keeps its last readings until the server can be read again.
          Unavailable: () => Effect.void,
          Interrupted: () => Effect.void,
        }),
      ),
    );
    const stop = () => following.interruptUnsafe();
    return Object.assign(stop, super.onUpdate(query, args, callback), { unsubscribe: stop });
  }

  override async query<Query extends AnyQuery>(query: Query, args: FunctionArgs<Query>): Promise<Awaited<FunctionReturnType<Query>>> {
    try {
      const answer: FunctionReturnType<Query> = await Effect.runPromise(readOnce(this.server, { query, args }));
      return answer;
    } catch (cause) {
      throw new Error(formatFailure(cause, DIAGRAM_WHAT_FAILED), { cause });
    }
  }

  override async close() {
    this.onClose();
  }
}
