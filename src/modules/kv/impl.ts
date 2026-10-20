import { Effect, Option } from "effect";
import { implementing, type EffectGen } from "effective-modules";
import { appModules } from "../index";
import type { IKeyValue } from "./interface";
import { KeyValueError } from "./interface";

/**
 * Workers KV. Its writes are eventually consistent between regions, which is why nothing stored here
 * grants authority — only retires a challenge that has already been spent, where a stale read costs a
 * failed ceremony rather than an accepted one.
 */
export class KeyValueImpl extends implementing(appModules.KeyValue).uses(appModules.Bindings) implements IKeyValue {
  *get(key: string): EffectGen<Option.Option<string>, KeyValueError> {
    const { EPHEMERAL } = yield* this.dependencies.Bindings.env();
    const value = yield* Effect.tryPromise({
      try: () => EPHEMERAL.get(key),
      catch: (cause) => new KeyValueError({ key, message: messageOf(cause) }),
    });
    return Option.fromNullOr(value);
  }

  *put(key: string, value: string, ttlSeconds: number): EffectGen<void, KeyValueError> {
    const { EPHEMERAL } = yield* this.dependencies.Bindings.env();
    yield* Effect.tryPromise({
      // KV refuses an expiry under 60 seconds, so a short-lived challenge is stored slightly longer
      // than it is honoured. Single-use enforcement, not expiry, is what actually retires it.
      try: () => EPHEMERAL.put(key, value, { expirationTtl: Math.max(60, Math.ceil(ttlSeconds)) }),
      catch: (cause) => new KeyValueError({ key, message: messageOf(cause) }),
    });
  }

  *delete(key: string): EffectGen<void, KeyValueError> {
    const { EPHEMERAL } = yield* this.dependencies.Bindings.env();
    yield* Effect.tryPromise({
      try: () => EPHEMERAL.delete(key),
      catch: (cause) => new KeyValueError({ key, message: messageOf(cause) }),
    });
  }
}

const messageOf = (cause: unknown): string => cause instanceof Error ? cause.message : String(cause);
