import { Effect, Layer, Option, Redacted } from "effect";
import { appModules } from "../modules";
import { Authenticated, Caller, Unauthorized } from "./contract";
import { lift } from "./handlers/shared";

/**
 * Resolves the bearer token on every authenticated endpoint and puts the result in context as `Caller`.
 *
 * Every reason a token might not be usable — unknown, expired, revoked, or minted by someone who has
 * since left the project — produces the same answer. A caller must not be able to tell a revoked token
 * from a mistyped one.
 */
export const authenticatedLayer = Layer.effect(Authenticated)(Effect.gen(function* () {
  const sessions = yield* appModules.Sessions;
  return {
    bearer: (httpEffect, { credential }) => Effect.gen(function* () {
      const resolved = yield* Effect.orDie(lift(() => sessions.resolve(Redacted.value(credential))));
      if (Option.isNone(resolved)) {
        return yield* Effect.fail(new Unauthorized({ message: "That token is not valid" }));
      }
      return yield* Effect.provideService(httpEffect, Caller, resolved.value);
    }),
  };
}));
