import { api, convexUrl } from "@jive-sh/server-client";
import { ConvexHttpClient } from "convex/browser";
import { isVisible } from "./foreground";
import { isSessionEnded, isSessionEndedReason } from "./problem";
import { createSessionRenewal } from "./sessionRenewal";
import { endSession, sessionIsCurrent, writeSessionExpiry } from "./sessionState";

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
  query: observe(client.query.bind(client), renewOnActivity),
  mutation: observe(client.mutation.bind(client), renewOnActivity),
  action: observe(client.action.bind(client), renewOnActivity),
});

export const server = observedServer(true);
/** Polls, their follow-up reads, and sign-out still observe authentication refusals. */
export const serverWithoutRenewal = observedServer(false);
