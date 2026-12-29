import { Effect, Option, pipe, Schema } from "effect";
import { AccessTokenUnreachable, type TokenDenied } from "./errors";

/** A short-lived token for the billing server and when it runs out, in milliseconds since the epoch. */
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
