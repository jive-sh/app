import { Data, Schema } from "effect";
import type { EffectGen } from "effective-modules";
import type { KeyValueError } from "../kv/interface";

/**
 * WebAuthn challenges. A challenge is the only thing standing between a captured assertion and a
 * replayed one, so two properties matter and both are enforced here: it is issued by the server, and it
 * can be spent exactly once.
 *
 * For a step-up operation the challenge also carries the hash of the statement being authorised. The
 * signature is then bound to one action — approving "disconnect the npm integration" cannot be replayed
 * as "publish to the production tag" — without any pending-operation row having to exist.
 */

export class ChallengeRejected extends Data.TaggedError("ChallengeRejected")<{
  readonly reason: "unknown" | "expired" | "wrong-purpose" | "wrong-statement";
}> {}

export const ChallengePurpose = Schema.Literals(["registration", "sign-in", "step-up"]);
export type ChallengePurpose = Schema.Schema.Type<typeof ChallengePurpose>;

export interface ChallengeBinding {
  readonly purpose: ChallengePurpose;
  /** Set when the ceremony is for a known account: adding a passkey, or any step-up. */
  readonly accountId?: string;
  /** Carried from `registration/options` so the account created is the one the options were for. */
  readonly username?: string;
  /** SHA-256 of the statement, for `step-up` only. */
  readonly statementHash?: string;
}

export interface IChallenges {
  /** Issues a single-use challenge, returning the value to put in the WebAuthn options. */
  issue(binding: ChallengeBinding): EffectGen<string, KeyValueError>;
  /**
   * Spends a challenge, returning what it was bound to. A second call with the same value fails,
   * which is what makes an intercepted assertion worthless.
   */
  consume(
    challenge: string,
    expected: ChallengeBinding,
  ): EffectGen<ChallengeBinding, ChallengeRejected | KeyValueError>;
}
