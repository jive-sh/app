import { Data } from "effect";

/** No one is signed in on this device. */
export class NoSession extends Data.TaggedError("NoSession") {}

/** @jive-sh/server decided against a token for a server: the account may not use it, or its session ended. */
export class AccessTokenRefused extends Data.TaggedError("AccessTokenRefused")<{ readonly cause: unknown }> {}

/** The outcomes that end a server's connection until someone asks again. */
export type TokenDenied = NoSession | AccessTokenRefused;

/** No usable token now, and no decision either: this device is offline, or a server can't sign or check one yet. */
export class AccessTokenUnreachable extends Data.TaggedError("AccessTokenUnreachable")<{ readonly cause: unknown }> {}

/** The connection ended before the server's answer arrived, so what it did with the request isn't known. */
export class ConnectionLost extends Data.TaggedError("ConnectionLost") {}
