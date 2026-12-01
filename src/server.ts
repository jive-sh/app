import { convexUrl } from "@jive-sh/server-client";
import { ConvexHttpClient } from "convex/browser";
import { isSessionEnded, isSessionEndedReason } from "./problem";
import { endSession } from "./sessionState";

const client = new ConvexHttpClient(convexUrl);

/** Every authenticated function shares the same session boundary, including mutations and actions. */
function observe<F extends (...args: never[]) => Promise<unknown>>(call: F): F {
  const observed = async (...args: Parameters<F>) => {
    const input = args[1] as { readonly sessionToken?: unknown } | undefined;
    const token = input?.sessionToken;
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

export const server = {
  query: observe(client.query.bind(client)),
  mutation: observe(client.mutation.bind(client)),
  action: observe(client.action.bind(client)),
};
