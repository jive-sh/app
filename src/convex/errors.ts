import { Data, Option } from "effect";
import { ConvexError } from "./functions";

/** No one is signed in on this device. */
export class NoSession extends Data.TaggedError("NoSession") {}

/** @jive-sh/server decided against a token for a server: the account may not use it, or its session ended. */
export class AccessTokenRefused extends Data.TaggedError("AccessTokenRefused")<{ readonly cause: unknown }> {}

/** The outcomes that end a server's connection until someone asks again. */
export type TokenDenied = NoSession | AccessTokenRefused;

/** No usable token now, and no decision either: this device is offline, or a server can't sign or check one yet. */
export class AccessTokenUnreachable extends Data.TaggedError("AccessTokenUnreachable")<{ readonly cause: unknown }> {}

/** The connection ended before a read was answered, or before a mutation or an action was made, so nothing has changed. */
export class ConnectionLost extends Data.TaggedError("ConnectionLost") {}

/**
 * A one-time call was made and its answer didn't arrive in time (`answerLimits.ts`), or was lost with the connection.
 * `maybeFirstStep` is what to do when the call may have happened, and none for a call that only asks.
 */
export class CallUnanswered extends Data.TaggedError("CallUnanswered")<{
  readonly server: string;
  readonly maybeFirstStep: Option.Option<string>;
}> {}

/** The Convex server explicitly refused the call with an application ConvexError payload. */
export class ConvexRefusal extends Data.TaggedError("ConvexRefusal")<{
  readonly server: string;
  readonly data: unknown;
  readonly cause: unknown;
}> {}

/** The device could not reach the Convex server over the network (offline, DNS, aborted connection, timeout). */
export class ConvexNetworkError extends Data.TaggedError("ConvexNetworkError")<{
  readonly server: string;
  readonly cause: unknown;
}> {}

/** The Convex server failed unexpectedly (transient Server Error, missing public function, or unexpected fault). */
export class ConvexServerFault extends Data.TaggedError("ConvexServerFault")<{
  readonly server: string;
  readonly kind: "serverError" | "functionNotFound" | "unexpected";
  readonly cause: unknown;
}> {}

/** No access token for a server. */
type AccessTokenFailure = AccessTokenRefused | AccessTokenUnreachable;

/** Closed union of typed failures produced by Jive's Effect wrapper over Convex. */
export type ConvexCallError = NoSession | AccessTokenFailure | ConnectionLost | CallUnanswered | ConvexRefusal | ConvexNetworkError | ConvexServerFault;

export const isConvexCallError = (cause: unknown): cause is ConvexCallError =>
  cause instanceof NoSession ||
  cause instanceof AccessTokenRefused ||
  cause instanceof AccessTokenUnreachable ||
  cause instanceof ConnectionLost ||
  cause instanceof CallUnanswered ||
  cause instanceof ConvexRefusal ||
  cause instanceof ConvexNetworkError ||
  cause instanceof ConvexServerFault;

const NETWORK_ERROR_PATTERN =
  /failed to fetch|network request failed|load failed|unable to resolve host|no address associated with hostname|network is unreachable|enetunreach|econnrefused|econnreset|etimedout|connection refused|timed out|software caused connection abort|internet connection appears to be offline|websocket/i;

const FUNCTION_NOT_FOUND_PATTERN = /could not find public function/i;

const SERVER_ERROR_PATTERN = /\bserver error\b|\binternal server error\b|\bhttp\s*50[0234]\b|\bbad gateway\b|\bservice unavailable\b|\bgateway timeout\b/i;

export const isNetworkErrorMessage = (message: string): boolean => NETWORK_ERROR_PATTERN.test(message);

export const isFunctionNotFoundMessage = (message: string): boolean => FUNCTION_NOT_FOUND_PATTERN.test(message);

export const isConvexServerErrorMessage = (message: string): boolean => SERVER_ERROR_PATTERN.test(message);

/** What Convex's client says, once connected again, of an action it had sent before its connection dropped. The server still finishes it. */
export const isActionCutOffMessage = (message: string): boolean => /connection lost while action was in flight/i.test(message);

/** Extracts the application payload from either a typed `ConvexRefusal` or a raw `ConvexError`. */
export const unwrapConvexErrorData = (cause: unknown): Option.Option<unknown> => {
  if (cause instanceof ConvexRefusal) return Option.some(cause.data);
  if (cause instanceof ConvexError) return Option.some(cause.data);
  return Option.none();
};

/** Classifies any thrown Convex client failure into a typed `ConvexCallError` at the `src/convex/` boundary. */
export const classifyConvexError = (server: string, cause: unknown): ConvexCallError => {
  if (isConvexCallError(cause)) return cause;
  if (cause instanceof ConvexError) return new ConvexRefusal({ server, data: cause.data, cause });
  if (cause instanceof Error) {
    if (isNetworkErrorMessage(cause.message)) return new ConvexNetworkError({ server, cause });
    if (isFunctionNotFoundMessage(cause.message)) return new ConvexServerFault({ server, kind: "functionNotFound", cause });
    if (isConvexServerErrorMessage(cause.message)) return new ConvexServerFault({ server, kind: "serverError", cause });
    return new ConvexServerFault({ server, kind: "unexpected", cause });
  }
  return new ConvexServerFault({ server, kind: "unexpected", cause });
};

/**
 * Whether a failure is a transient outage or transport interruption (offline, dropped connection, or backend
 * `Server Error`) that must preserve cached copies rather than evicting them from disk.
 */
export const isTransientConvexFailure = (cause: unknown): boolean => {
  if (cause instanceof ConvexNetworkError || cause instanceof AccessTokenUnreachable || cause instanceof ConnectionLost || cause instanceof CallUnanswered)
    return true;
  if (cause instanceof ConvexServerFault) return cause.kind === "serverError";
  if (cause instanceof ConvexRefusal || cause instanceof ConvexError || cause instanceof AccessTokenRefused || cause instanceof NoSession) return false;
  if (cause instanceof Error) return isNetworkErrorMessage(cause.message) || isConvexServerErrorMessage(cause.message);
  return false;
};

/**
 * Whether a server may have failed because it has no such function, as one from before the function was added does. A
 * production deployment doesn't say: it answers a function it lacks and one that broke with the same `Server Error`
 * (https://docs.convex.dev/functions/error-handling/#differences-in-error-reporting-between-dev-and-prod).
 */
export const mayLackFunction = (cause: unknown): boolean => cause instanceof ConvexServerFault && cause.kind !== "unexpected";
