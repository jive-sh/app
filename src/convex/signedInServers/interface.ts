import { Context, Data, type Effect } from "effect";
import type { RequestAccessToken } from "../accessToken";
import type { AccessTokenUnreachable, ConnectionLost, TokenDenied } from "../errors";
import type { FunctionArgs, FunctionReference, FunctionReturnType } from "../functions";
import type { LiveServer } from "../liveServer";

/** A server the app signs in to with short-lived tokens from @jive-sh/server. */
export type ServerAddress = Data.TaggedEnum<{
  /** An organization's own server, from `organizations:list`'s `convexServer`. */
  Organization: { readonly organization: string; readonly url: string };
  /** The one organization whose server is the billing server, from `billing:mine`. */
  Billing: { readonly url: string };
}>;
export const ServerAddress = Data.taggedEnum<ServerAddress>();

const ORGANIZATION = "organization:";
/** What a server's connection and copies are kept under. */
export const organizationServerName = (organization: string) => ORGANIZATION + organization;
export const isOrganizationServerName = (name: string) => name.startsWith(ORGANIZATION);
export const serverNameOf = ServerAddress.$match({
  Organization: ({ organization }) => organizationServerName(organization),
  Billing: () => "billing",
});

/** What a call fails with: the server's own error, or why it had none to give. */
export type CallFailed = TokenDenied | AccessTokenUnreachable | ConnectionLost | Error;

/**
 * A server that needs a token. Nothing reaches it without one that is valid at that moment: a connection opens only
 * once there is a token, and closes when the token can't be trusted. A new one then opens with a new token.
 */
export interface SignedInServer extends LiveServer {
  mutation<Mutation extends FunctionReference<"mutation">>(
    mutation: Mutation,
    args: FunctionArgs<Mutation>,
  ): Effect.fn.Return<FunctionReturnType<Mutation>, CallFailed>;
  action<Action extends FunctionReference<"action">>(action: Action, args: FunctionArgs<Action>): Effect.fn.Return<FunctionReturnType<Action>, CallFailed>;
  /** Replaces the connection, for a server that has just begun to accept tokens. */
  reconnect(): Effect.fn.Return<void>;
  close(): Effect.fn.Return<void>;
}

/** The servers this session is signed in to, one connection each. */
export interface ISignedInServers {
  /** The same server until its address or the session changes. */
  get(address: ServerAddress): Effect.fn.Return<SignedInServer>;
  /** Closes a server's connection and lets go of its token. One that is needed again asks for a new token. */
  close(name: string): Effect.fn.Return<void>;
  /** Closes every connection. None outlives the session it was signed in with. */
  closeAll(): Effect.fn.Return<void>;
}
export class SignedInServers extends Context.Service<SignedInServers, ISignedInServers>()("SignedInServers") {}

/** What signing in to a server takes from the app. */
export interface IServerAccess {
  requestToken(address: ServerAddress): ReturnType<RequestAccessToken>;
  /** @jive-sh/server refused the account this server. Being out of reach is not a refusal. */
  refused(server: string): Effect.fn.Return<void>;
}
export class ServerAccess extends Context.Service<ServerAccess, IServerAccess>()("ServerAccess") {}
