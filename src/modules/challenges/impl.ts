import { Effect, Option, Schema } from "effect";
import { implementing, type EffectGen } from "effective-modules";
import { appModules } from "../index";
import type { KeyValueError } from "../kv/interface";
import type { ChallengeBinding, IChallenges } from "./interface";
import { ChallengePurpose, ChallengeRejected } from "./interface";

/**
 * Five minutes is long enough for a person to find their key and short enough that a leaked challenge
 * is rarely still live. Expiry is a backstop; single-use is the actual defence.
 */
const TTL_SECONDS = 300;

const StoredChallenge = Schema.fromJsonString(Schema.Struct({
  purpose: ChallengePurpose,
  accountId: Schema.optionalKey(Schema.String),
  username: Schema.optionalKey(Schema.String),
  statementHash: Schema.optionalKey(Schema.String),
  expiresAt: Schema.Number,
}));

export class ChallengesImpl extends implementing(appModules.Challenges)
  .uses(appModules.KeyValue, appModules.Crypto)
  implements IChallenges {

  *issue(binding: ChallengeBinding): EffectGen<string, KeyValueError> {
    // A challenge is a bearer value, so the token minter is reused: 32 random bytes, URL-safe, which
    // is also the encoding WebAuthn expects.
    const { token } = yield* this.dependencies.Crypto.mintToken("");
    const record = yield* Effect.orDie(Schema.encodeEffect(StoredChallenge)({
      ...binding,
      expiresAt: Date.now() + TTL_SECONDS * 1000,
    }));

    // Stored under the challenge's own digest, so the key-value store never holds the value a client
    // presents and a dump of it cannot be replayed.
    yield* this.dependencies.KeyValue.put(yield* this.key(token), record, TTL_SECONDS);
    return token;
  }

  *consume(
    challenge: string,
    expected: ChallengeBinding,
  ): EffectGen<ChallengeBinding, ChallengeRejected | KeyValueError> {
    const key = yield* this.key(challenge);
    const stored = yield* this.dependencies.KeyValue.get(key);
    if (Option.isNone(stored)) {
      return yield* Effect.fail(new ChallengeRejected({ reason: "unknown" }));
    }

    // Removed before anything is checked, so a failed attempt burns the challenge too: retrying with a
    // guessed statement must not be free.
    yield* this.dependencies.KeyValue.delete(key);

    const record = yield* Effect.mapError(
      Schema.decodeUnknownEffect(StoredChallenge)(stored.value),
      () => new ChallengeRejected({ reason: "unknown" }),
    );

    if (record.expiresAt < Date.now()) {
      return yield* Effect.fail(new ChallengeRejected({ reason: "expired" }));
    }
    if (record.purpose !== expected.purpose) {
      return yield* Effect.fail(new ChallengeRejected({ reason: "wrong-purpose" }));
    }
    if (expected.accountId !== undefined && record.accountId !== expected.accountId) {
      return yield* Effect.fail(new ChallengeRejected({ reason: "wrong-purpose" }));
    }
    if (expected.statementHash !== undefined && record.statementHash !== expected.statementHash) {
      return yield* Effect.fail(new ChallengeRejected({ reason: "wrong-statement" }));
    }
    return record;
  }

  private *key(challenge: string): EffectGen<string, never> {
    return `challenge:${yield* this.dependencies.Crypto.digest(challenge)}`;
  }
}
