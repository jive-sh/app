import { convexUrl } from "./serverEndpoints";
import { api } from "@jive-sh/server-client";
import { ConvexHttpClient } from "convex/browser";
import { makeFunctionReference } from "convex/server";
import { Effect, Option } from "effect";
import { isVisible } from "./foreground";
import { AccessTokenRefused, createOrganizationServers } from "./organizationServer";
import { isSessionEnded, isSessionEndedReason } from "./problem";
import { createSessionRenewal } from "./sessionRenewal";
import { endSession, onSessionEnded, readSessionToken, sessionIsCurrent, writeSessionExpiry } from "./sessionState";

const client = new ConvexHttpClient(convexUrl);
export const sessionRenewal = createSessionRenewal({
  isVisible,
  isCurrent: sessionIsCurrent,
  request: (sessionToken) => client.mutation(api.sessions.renew, { sessionToken }, { skipQueue: true }),
  storeExpiry: writeSessionExpiry,
  end: endSession,
  now: Date.now,
});

export function recordSessionActivity(token: string): void {
  void sessionRenewal.renew(token, "activity").catch(() => undefined);
}

/** Every authenticated function shares the same session boundary, including mutations and actions. */
function observe<F extends (...args: never[]) => Promise<unknown>>(call: F, renewOnActivity: boolean): F {
  const observed = async (...args: Parameters<F>) => {
    const input = args[1] as { readonly sessionToken?: unknown } | undefined;
    const token = input?.sessionToken;
    if (renewOnActivity && typeof token === "string") recordSessionActivity(token);
    try {
      const result = await call(...args);
      if (typeof token === "string" && result !== null && typeof result === "object"
        && "status" in result && result.status === "refused" && "reason" in result && isSessionEndedReason(result.reason)) {
        await endSession(token);
      }
      return result;
    } catch (cause) {
      if (typeof token === "string" && isSessionEnded(cause)) await endSession(token);
      throw cause;
    }
  };
  return observed as F;
}

const observedServer = (renewOnActivity: boolean) => ({
  mutation: observe(client.mutation.bind(client), renewOnActivity),
  action: observe(client.action.bind(client), renewOnActivity),
});

// Foreground revalidation requires a fresh response even if the account subscription is reconnecting.
const query = observe(client.query.bind(client), false);
export const validateSessionAccount = (sessionToken: string) => query(api.accounts.me, { sessionToken });

export const server = observedServer(true);
/** Actions used by polls and by sign-out observe refusals without requesting session renewal. */
export const serverWithoutRenewal = observedServer(false);

const organizationAccessToken = makeFunctionReference<"action", { sessionToken: string; organization: string }, { token: string; expiresAt: number }>("organizations:accessToken");

/** Clients for organizations' own servers, signed in with the account's session (`organizationServer.ts`); a token fetch, like a poll, is not a use of the session. */
export const organizationServers = createOrganizationServers({
  readSessionToken: function* () {
    return Option.fromUndefinedOr(yield* Effect.promise(() => readSessionToken()));
  },
  requestAccessToken: function* (input) {
    return yield* Effect.tryPromise({
      try: () => serverWithoutRenewal.action(organizationAccessToken, input),
      catch: (cause) => new AccessTokenRefused({ cause }),
    });
  },
  onSessionEnded,
});
