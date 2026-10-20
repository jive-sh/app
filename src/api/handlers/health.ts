import { Effect } from "effect";
import { HttpApiBuilder } from "effect/unstable/httpapi";
import { api } from "../contract";
import { VERSION } from "../version";

/** Unauthenticated on purpose: a health check that needs a credential cannot be used by a load balancer. */
export const healthHandlers = HttpApiBuilder.group(api, "health", (handlers) =>
  handlers.handle("get", () => Effect.succeed({ status: "ok" as const, version: VERSION })));
