import { Data, Effect, Match, Option, pipe, Schema } from "effect";
import { AccessTokenRefused, AccessTokenUnreachable, NoSession, type TokenDenied } from "./errors";

/** A short-lived token for a Convex server and when it runs out, in milliseconds since the epoch. */
export interface AccessToken {
  readonly token: string;
  readonly expiresAt: number;
}

/** A token as this device may use it, by its own clock. */
export interface HeldToken {
  readonly token: string;
  readonly trustedUntil: number;
}

/** One request for a token. */
export type RequestAccessToken = () => Effect.fn.Return<AccessToken, TokenDenied | AccessTokenUnreachable>;

/** A token is let go this long before it runs out, so none runs out on its way to the server. */
const EXPIRY_MARGIN_MS = 10_000;

/** The middle part of a JWT. */
const Claims = pipe(Schema.StringFromBase64Url, Schema.decodeTo(Schema.fromJsonString(Schema.Struct({ iat: Schema.Number }))));

const getIssuedAt = (token: string): Option.Option<number> =>
  pipe(
    Option.fromUndefinedOr(token.split(".")[1]),
    Option.flatMap(Schema.decodeUnknownOption(Claims)),
    Option.map(({ iat }) => iat * 1000),
  );

/**
 * Counts a token's life from when it was asked for, so a device whose clock is wrong never trusts it too long. Whatever
 * goes wrong while asking, such as storage that can't be read, comes out as one of the typed failures.
 */
export const requestHeldToken = Effect.fn(function* (request: RequestAccessToken) {
  const askedAt = Date.now();
  const { token, expiresAt } = yield* pipe(
    Effect.gen(request),
    Effect.catchDefect((cause) => Effect.fail(new AccessTokenUnreachable({ cause }))),
  );
  const lifetime = expiresAt - Option.getOrElse(getIssuedAt(token), () => askedAt);
  const trustedUntil = askedAt + lifetime - EXPIRY_MARGIN_MS;
  if (trustedUntil <= Date.now()) return yield* Effect.fail(new AccessTokenUnreachable({ cause: "The token ran out on its way here" }));
  return { token, trustedUntil } satisfies HeldToken;
});

/** What asking for a token came to, as plain data, for the diagram's webview, which only JSON reaches. */
export type AccessTokenAnswer = Data.TaggedEnum<{
  Granted: { readonly accessToken: AccessToken };
  NoSession: {};
  Refused: {};
  Unreachable: {};
}>;
export const AccessTokenAnswer = Data.taggedEnum<AccessTokenAnswer>();

export const toAccessTokenAnswer = (request: Effect.Effect<AccessToken, TokenDenied | AccessTokenUnreachable>): Effect.Effect<AccessTokenAnswer> =>
  Effect.match(request, {
    onSuccess: (accessToken) => AccessTokenAnswer.Granted({ accessToken }),
    onFailure: (error): AccessTokenAnswer =>
      pipe(
        Match.value(error),
        Match.tag("NoSession", () => AccessTokenAnswer.NoSession()),
        Match.tag("AccessTokenRefused", () => AccessTokenAnswer.Refused()),
        Match.tag("AccessTokenUnreachable", () => AccessTokenAnswer.Unreachable()),
        Match.exhaustive,
      ),
  });

export const fromAccessTokenAnswer = (answer: AccessTokenAnswer): Effect.Effect<AccessToken, TokenDenied | AccessTokenUnreachable> =>
  pipe(
    Match.value(answer),
    Match.tag("Granted", ({ accessToken }) => Effect.succeed(accessToken)),
    Match.tag("NoSession", () => Effect.fail(new NoSession())),
    Match.tag("Refused", (cause) => Effect.fail(new AccessTokenRefused({ cause }))),
    Match.tag("Unreachable", (cause) => Effect.fail(new AccessTokenUnreachable({ cause }))),
    Match.exhaustive,
  );
