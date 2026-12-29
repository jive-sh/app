import type { ConvexReactClient } from "convex/react";
import { Data, Deferred, Effect, Exit, Fiber, Option, pipe, Schedule, Stream, SubscriptionRef } from "effect";
import { requestHeldToken, type RequestAccessToken } from "../accessToken";
import { AccessTokenUnreachable, classifyConvexError, ConnectionLost, type TokenDenied } from "../errors";
import type { FunctionArgs, FunctionReference, FunctionReturnType } from "../functions";
import { Answer, clientAnswers, type LiveCall } from "../liveServer";
import type { CallFailed, SignedInServer } from "./interface";
import { openSessionTokenClient, openSignedInClient, type SignedInClient } from "./signedInClient";

export type SignedInAuthMode = "sessionToken" | "jwt";

type Connection = Data.TaggedEnum<{
  /** Nothing has asked for this server yet, or it was closed. */
  Closed: {};
  /** Waiting for a credential. */
  Connecting: {};
  Open: SignedInClient;
  /** There is no credential now. It is asked for again until there is. */
  Unreachable: { readonly cause: AccessTokenUnreachable };
  /** There will be no credential. It is asked for again when something new needs the server. */
  Denied: { readonly cause: TokenDenied };
}>;
const Connection = Data.taggedEnum<Connection>();

/** Waits half a second, then twice as long each time, up to ten seconds. */
const UNTIL_REACHED = Schedule.jittered(Schedule.min([Schedule.exponential("500 millis"), Schedule.spaced("10 seconds")]));

const isUnreachable = (error: unknown) => error instanceof AccessTokenUnreachable;

const untilReached = <A, E, R>(attempt: Effect.Effect<A, E | AccessTokenUnreachable, R>) =>
  pipe(
    attempt,
    Effect.retry({ while: isUnreachable, schedule: UNTIL_REACHED }),
    // The schedule never ends, so nothing is left unreachable.
    Effect.catchIf(isUnreachable, Effect.die),
  );

const withSessionToken = <Args extends Readonly<Record<string, unknown>>>(args: Args, maybeSessionToken: Option.Option<string>): Args =>
  Option.match(maybeSessionToken, {
    onNone: () => args,
    onSome: (sessionToken) => Object.assign({}, args, { sessionToken }),
  });

class SignedInServerImpl implements SignedInServer {
  private maybeHolding = Option.none<Fiber.Fiber<void>>();

  constructor(
    readonly name: string,
    private readonly url: string,
    private readonly authMode: SignedInAuthMode,
    private readonly requestToken: RequestAccessToken,
    private readonly refused: () => Effect.fn.Return<void>,
    private readonly connection: SubscriptionRef.SubscriptionRef<Connection>,
  ) {}

  answers(call: LiveCall): Stream.Stream<Answer> {
    return Stream.unwrap(
      Effect.as(
        Effect.gen(() => this.connect()),
        pipe(
          SubscriptionRef.changes(this.connection),
          Stream.switchMap(
            Connection.$match({
              Closed: () => Stream.make(Answer.Interrupted()),
              Connecting: () => Stream.make(Answer.Interrupted()),
              Open: ({ client, maybeSessionToken }) =>
                clientAnswers(client, { query: call.query, args: withSessionToken(call.args, maybeSessionToken) }, this.name),
              Unreachable: ({ cause }) => Stream.make(Answer.Unavailable({ error: cause })),
              Denied: ({ cause }) => Stream.make(Answer.Failed({ error: cause })),
            }),
          ),
        ),
      ),
    );
  }

  *mutation<Mutation extends FunctionReference<"mutation">>(
    mutation: Mutation,
    args: FunctionArgs<Mutation>,
  ): Effect.fn.Return<FunctionReturnType<Mutation>, CallFailed> {
    return yield* this.call((client, maybeSessionToken) => client.mutation(mutation, withSessionToken(args, maybeSessionToken)));
  }

  *action<Action extends FunctionReference<"action">>(action: Action, args: FunctionArgs<Action>): Effect.fn.Return<FunctionReturnType<Action>, CallFailed> {
    return yield* this.call((client, maybeSessionToken) => client.action(action, withSessionToken(args, maybeSessionToken)));
  }

  *reconnect(): Effect.fn.Return<void> {
    yield* this.close();
    yield* this.connect();
  }

  *close(): Effect.fn.Return<void> {
    const maybeHolding = this.maybeHolding;
    this.maybeHolding = Option.none();
    yield* SubscriptionRef.set(this.connection, Connection.Closed());
    if (Option.isSome(maybeHolding)) yield* Fiber.interrupt(maybeHolding.value);
  }

  private *call<A>(run: (client: ConvexReactClient, maybeSessionToken: Option.Option<string>) => Promise<A>): Effect.fn.Return<A, CallFailed> {
    const { client, maybeSessionToken, ended } = yield* this.opened();
    return yield* Effect.raceFirst(
      Effect.tryPromise({ try: () => run(client, maybeSessionToken), catch: (cause) => classifyConvexError(this.name, cause) }),
      Effect.andThen(Effect.exit(Deferred.await(ended)), Effect.fail(new ConnectionLost())),
    );
  }

  /** A client whose credential was just checked. Someone is waiting, so a server that had none is asked again now. */
  private *opened(): Effect.fn.Return<SignedInClient, CallFailed> {
    const current = yield* SubscriptionRef.get(this.connection);
    if (current._tag !== "Connecting" && !(current._tag === "Open" && current.isTrusted())) yield* this.reconnect();
    const settled = yield* pipe(
      SubscriptionRef.changes(this.connection),
      Stream.filter(({ _tag }) => _tag !== "Connecting"),
      Stream.runHead,
      Effect.map(Option.getOrElse(() => Connection.Closed())),
    );
    if (settled._tag === "Open") return settled;
    return yield* Effect.fail(settled._tag === "Unreachable" || settled._tag === "Denied" ? settled.cause : new ConnectionLost());
  }

  /** Starts holding a connection, unless one is held already. */
  private *connect(): Effect.fn.Return<void> {
    if (Option.isSome(this.maybeHolding)) return;
    // Set before anything else can run, so two first uses share one connection.
    const started = yield* Deferred.make<void>();
    const holding = yield* Effect.forkDetach(
      Effect.andThen(
        Deferred.await(started),
        Effect.gen(() => this.hold()),
      ),
    );
    this.maybeHolding = Option.some(holding);
    yield* SubscriptionRef.set(this.connection, Connection.Connecting());
    yield* Deferred.done(started, Exit.void);
  }

  /** Opens a client, and another each time one ends, until a credential is denied. */
  private *hold(): Effect.fn.Return<void> {
    yield* pipe(
      Effect.scoped(Effect.gen(() => this.openOnce())),
      // An address Convex rejects must not leave pages loading with nothing trying again.
      Effect.catchDefect((cause) => Effect.fail(new AccessTokenUnreachable({ cause }))),
      Effect.tapErrorTag("AccessTokenUnreachable", (cause) => SubscriptionRef.set(this.connection, Connection.Unreachable({ cause }))),
      untilReached,
      Effect.forever,
      Effect.catchTag("AccessTokenRefused", (cause) =>
        Effect.andThen(
          Effect.gen(() => this.refused()),
          Effect.fail(cause),
        ),
      ),
      Effect.catch((cause) => {
        this.maybeHolding = Option.none();
        return SubscriptionRef.set(this.connection, Connection.Denied({ cause }));
      }),
    );
  }

  private *openOnce() {
    const signedIn =
      this.authMode === "sessionToken"
        ? yield* openSessionTokenClient({
            url: this.url,
            sessionToken: (yield* pipe(
              Effect.gen(this.requestToken),
              Effect.catchDefect((cause) => Effect.fail(new AccessTokenUnreachable({ cause }))),
            )).token,
          })
        : yield* openSignedInClient({
            url: this.url,
            token: yield* requestHeldToken(this.requestToken),
            renew: untilReached(requestHeldToken(this.requestToken)),
          });
    yield* SubscriptionRef.set(this.connection, Connection.Open(signedIn));
    yield* Deferred.await(signedIn.ended);
    yield* SubscriptionRef.set(this.connection, Connection.Connecting());
  }
}

export const makeSignedInServer = Effect.fn(function* ({
  name,
  url,
  authMode,
  requestToken,
  refused,
}: {
  readonly name: string;
  readonly url: string;
  readonly authMode: SignedInAuthMode;
  readonly requestToken: RequestAccessToken;
  readonly refused: () => Effect.fn.Return<void>;
}) {
  const connection = yield* SubscriptionRef.make<Connection>(Connection.Closed());
  return new SignedInServerImpl(name, url, authMode, requestToken, refused, connection) satisfies SignedInServer;
});
