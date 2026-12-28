import { ConvexReactClient } from "convex/react";
import { Deferred, Effect, Option } from "effect";
import type { HeldToken } from "../accessToken";
import { AccessTokenUnreachable, type TokenDenied } from "../errors";

/** Convex renews a token this long before it runs out, which leaves time to reach @jive-sh/server first. */
const RENEWAL_LEEWAY_SECONDS = 30;

/** A client that is signed in, for as long as its credential can be trusted. */
export interface SignedInClient {
  readonly client: ConvexReactClient;
  /** Derived per-organization `sessionToken` injected into every query/mutation/action arg; none for JWT (`setAuth`) clients. */
  readonly maybeSessionToken: Option.Option<string>;
  /** Whether its credential can be sent now. Once false, it stays false and `ended` completes. */
  readonly isTrusted: () => boolean;
  /** Completes when the client must be replaced. Fails when there is no credential to replace it with. */
  readonly ended: Deferred.Deferred<void, TokenDenied | AccessTokenUnreachable>;
}

/**
 * Opens a plain Convex client authenticated via a locally derived per-organization `sessionToken` (`jive_org_...`)
 * passed in each function's arguments. No `setAuth`, no 10-minute JWT expiry timer, and instant reactive cutoff when
 * `@jive-sh/server` pushes a revocation to the organization's `syncedSessions` table.
 */
export const openSessionTokenClient = Effect.fn(function* ({
  url,
  sessionToken,
}: {
  readonly url: string;
  readonly sessionToken: string;
}) {
  const ended = yield* Deferred.make<void, TokenDenied | AccessTokenUnreachable>();
  const isTrusted = () => !Deferred.isDoneUnsafe(ended);
  const client = yield* Effect.acquireRelease(
    Effect.sync(() => new ConvexReactClient(url)),
    (opened) =>
      Effect.sync(() => {
        Deferred.doneUnsafe(ended, Effect.void);
        opened.close();
      }),
  );
  return { client, maybeSessionToken: Option.some(sessionToken), isTrusted, ended } satisfies SignedInClient;
});

/**
 * Opens a Convex client with a short-lived JWT already in hand (used for the billing server), and closes it with the scope.
 */
export const openSignedInClient = Effect.fn(function* ({
  url,
  token,
  renew,
}: {
  readonly url: string;
  readonly token: HeldToken;
  /** Waits until a new token is granted or denied. */
  readonly renew: Effect.Effect<HeldToken, TokenDenied>;
}) {
  const scope = yield* Effect.scope;
  const ended = yield* Deferred.make<void, TokenDenied | AccessTokenUnreachable>();
  let trustedUntil = token.trustedUntil;
  const end = (why: Effect.Effect<void, TokenDenied | AccessTokenUnreachable>) => {
    Deferred.doneUnsafe(ended, why);
  };
  const isTrusted = () => {
    if (!Deferred.isDoneUnsafe(ended) && Date.now() >= trustedUntil) end(Effect.void);
    return !Deferred.isDoneUnsafe(ended);
  };

  // Convex pauses its connection until this answers, and stays paused for good if it fails. So it never fails: a denial
  // ends the client, whose replacement doesn't depend on it, and closing the client drops what waits here.
  const renewed = Effect.gen(function* () {
    const answered = yield* Deferred.make<string>();
    yield* Effect.forkIn(
      Effect.matchEffect(renew, {
        onSuccess: (next) =>
          Effect.suspend(() => {
            trustedUntil = next.trustedUntil;
            return Deferred.succeed(answered, next.token);
          }),
        onFailure: (denied) => Effect.sync(() => end(Effect.fail(denied))),
      }),
      scope,
    );
    return yield* Deferred.await(answered);
  });

  const client = yield* Effect.acquireRelease(
    Effect.sync(() => {
      const opened = new ConvexReactClient(url, {
        authRefreshTokenLeewaySeconds: RENEWAL_LEEWAY_SECONDS,
        // The token was granted a moment ago. Asking for a second one would run every query twice.
        initialAuthTokenReuse: true,
        webSocketConstructor: class extends WebSocket {
          constructor(...args: ConstructorParameters<typeof WebSocket>) {
            super(...args);
            this.addEventListener("open", () => {
              isTrusted();
            });
          }
          override send(data: Parameters<WebSocket["send"]>[0]) {
            if (isTrusted()) super.send(data);
          }
        },
      });
      opened.setAuth(
        ({ forceRefreshToken }) => (forceRefreshToken ? Effect.runPromise(renewed) : Promise.resolve(token.token)),
        (authenticated) => {
          if (!authenticated) end(Effect.fail(new AccessTokenUnreachable({ cause: "The server doesn't accept its token yet" })));
        },
      );
      return opened;
    }),
    (opened) =>
      Effect.sync(() => {
        end(Effect.void);
        opened.close();
      }),
  );
  // Closes a client that couldn't renew in time, before it opens another connection.
  yield* Effect.forkScoped(
    Effect.gen(function* () {
      while (isTrusted()) yield* Effect.sleep(trustedUntil - Date.now());
    }),
  );
  return { client, maybeSessionToken: Option.none(), isTrusted, ended } satisfies SignedInClient;
});
