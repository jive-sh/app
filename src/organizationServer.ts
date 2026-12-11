import { ConvexClient } from "convex/browser";
import { ConvexReactClient } from "convex/react";
import { Data, Effect, Option, Result } from "effect";

/**
 * A Convex client for an organization's own server, which keeps that organization's connectors and workflows. Each
 * call to it carries a token @jive-sh/server signs for the signed-in account (`organizations:accessToken`), naming the
 * account, the organization and the account's role in it; the organization's server trusts it through `customJwt`.
 * The token lasts ten minutes, and Convex's client asks for a new one before it runs out and whenever the server
 * refuses one, so every token it sends was signed with the membership as it was at most ten minutes earlier.
 */

/** Where an organization's server is, from `organizations:list`'s `convexServer`. */
export interface OrganizationServerAddress {
  readonly organization: string;
  readonly url: string;
}

/** @jive-sh/server gave no token: the account isn't a member, the session ended, or the server couldn't be reached. */
export class AccessTokenRefused extends Data.TaggedError("AccessTokenRefused")<{ readonly cause: unknown }> {}

export interface AccessToken {
  readonly token: string;
  readonly expiresAt: number;
}

/** What the clients need from the app: the stored session, a token for it, and word when the session ends. */
export interface OrganizationServerAccess {
  readonly readSessionToken: () => Effect.fn.Return<Option.Option<string>>;
  readonly requestAccessToken: (input: { readonly sessionToken: string; readonly organization: string }) => Effect.fn.Return<AccessToken, AccessTokenRefused>;
  readonly onSessionEnded: (listener: () => void) => () => void;
}

export interface OrganizationServers {
  /** The one client for the organization's server at `url`; a new address replaces the organization's old client. */
  clientFor(address: OrganizationServerAddress): ConvexReactClient;
  /** Reauthenticate the current client after its server becomes available. Existing watches keep their client. */
  refreshAuth(address: OrganizationServerAddress): void;
  /**
   * A client for code outside React that subscribes by itself, such as the workflow platform's diagram, signed in the
   * same way; its owner closes it when done.
   */
  browserClientFor(address: OrganizationServerAddress): ConvexClient;
  /**
   * A token for the organization's server, for a client the app can't hand its session to, such as the diagram's inside
   * the app's webview; null when signed out or refused, so that client calls unauthenticated.
   */
  accessTokenFor(organization: string): Promise<string | null>;
}

export function createOrganizationServers(access: OrganizationServerAccess): OrganizationServers {
  const clients = new Map<string, { readonly url: string; readonly client: ConvexReactClient }>();

  // Signed out or refused, the client calls unauthenticated, and the organization's server sees no one.
  const accessTokenFor = Effect.fn(function* (organization: string) {
    const maybeSessionToken = yield* access.readSessionToken();
    if (Option.isNone(maybeSessionToken)) return null;
    const answer = yield* Effect.result(Effect.gen(() => access.requestAccessToken({ sessionToken: maybeSessionToken.value, organization })));
    return Result.isSuccess(answer) ? answer.success.token : null;
  });

  // A client keeps the account it was signed in as, so none outlives the session.
  access.onSessionEnded(() => {
    for (const { client } of clients.values()) void client.close();
    clients.clear();
  });

  const authenticate = (client: ConvexReactClient, organization: string) =>
    client.setAuth(() => Effect.runPromise(accessTokenFor(organization)));

  return {
    refreshAuth({ organization, url }) {
      const existing = clients.get(organization);
      if (existing?.url === url) authenticate(existing.client, organization);
    },
    clientFor({ organization, url }) {
      const existing = clients.get(organization);
      if (existing !== undefined && existing.url === url) return existing.client;
      if (existing !== undefined) void existing.client.close();
      const client = new ConvexReactClient(url);
      // Convex's client calls this whenever it needs a token: the runtime boundary.
      authenticate(client, organization);
      clients.set(organization, { url, client });
      return client;
    },
    accessTokenFor: (organization) => Effect.runPromise(accessTokenFor(organization)),
    browserClientFor({ organization, url }) {
      const client = new ConvexClient(url);
      client.setAuth(() => Effect.runPromise(accessTokenFor(organization)));
      return client;
    },
  };
}
