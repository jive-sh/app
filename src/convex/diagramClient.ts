import { ConvexClient } from "convex/browser";
import { Data, Effect, Stream } from "effect";
import { formatFailure } from "../problem";
import { ConvexServerFault } from "./errors";
import type { AnyQuery, FunctionArgs, FunctionReturnType } from "./functions";
import { Answer, readOnce, type LiveServer } from "./liveServer";

/** Expo passes the session to the diagram as JSON. */
export type DiagramSession = Data.TaggedEnum<{
  SignedIn: { readonly sessionToken: string };
  SignedOut: {};
}>;
export const DiagramSession = Data.taggedEnum<DiagramSession>();

const DIAGRAM_WHAT_FAILED = "Couldn’t load workflow details.";

/** Whether the server itself said this, a `Server Error` included, as against being out of reach. */
const isReply = (answer: Answer) =>
  answer._tag === "Answered" || answer._tag === "Failed" || (answer._tag === "Unavailable" && answer.error instanceof ConvexServerFault);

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
    // The diagram keeps its last readings until the server can be read again.
    const answers = Stream.filter(this.server.answers({ query, args }), ({ _tag }) => _tag !== "Unavailable");
    const stop = this.tell<Query>(answers, callback, onError);
    return Object.assign(stop, super.onUpdate(query, args, callback), { unsubscribe: stop });
  }

  /**
   * Hears each reply of the server to a query, a `Server Error` too, which `onUpdate` keeps quiet about. While the server is
   * out of reach there is no reply, and it goes on waiting for one. With `once`, it stops after the first.
   */
  onReply<Query extends AnyQuery>(
    { query, args, once }: { readonly query: Query; readonly args: FunctionArgs<Query>; readonly once: boolean },
    callback: (result: FunctionReturnType<Query>) => unknown,
    onError: (error: Error) => unknown,
  ): () => void {
    const replies = Stream.filter(this.server.answers({ query, args }), isReply);
    return this.tell<Query>(once ? Stream.take(replies, 1) : replies, callback, onError);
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

  /** Passes the answers on until stopped. An error says in words what failed, and its cause is the server's own. */
  private tell<Query extends AnyQuery>(
    answers: Stream.Stream<Answer>,
    callback: (result: FunctionReturnType<Query>) => unknown,
    onError: (error: Error) => unknown,
  ): () => void {
    const failed = ({ error }: { readonly error: Error }) =>
      Effect.sync(() => {
        onError(new Error(formatFailure(error, DIAGRAM_WHAT_FAILED), { cause: error }));
      });
    const following = Effect.runFork(
      Stream.runForEach(
        answers,
        Answer.$match({
          Answered: ({ data }) =>
            Effect.sync(() => {
              callback(data);
            }),
          Failed: failed,
          Unavailable: failed,
          Interrupted: () => Effect.void,
        }),
      ),
    );
    return () => following.interruptUnsafe();
  }
}
