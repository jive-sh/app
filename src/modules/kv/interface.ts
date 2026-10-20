import { Data, Option } from "effect";
import type { EffectGen } from "effective-modules";

/**
 * Short-lived, expiring state that must not live in the relational database: WebAuthn challenges and
 * the spent-challenge record that makes them single-use. Every entry carries a time to live, because
 * nothing stored here is worth keeping once its ceremony is over.
 */

export class KeyValueError extends Data.TaggedError("KeyValueError")<{
  readonly key: string;
  readonly message: string;
}> {}

export interface IKeyValue {
  get(key: string): EffectGen<Option.Option<string>, KeyValueError>;
  put(key: string, value: string, ttlSeconds: number): EffectGen<void, KeyValueError>;
  delete(key: string): EffectGen<void, KeyValueError>;
}
