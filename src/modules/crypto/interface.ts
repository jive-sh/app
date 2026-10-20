import { Data } from "effect";
import type { EffectGen } from "effective-modules";

/**
 * The cryptography the app depends on, all of it Web Crypto so that the same implementation runs on
 * Workers and in tests. Nothing here invents a scheme: tokens are random, digests are SHA-256, and
 * sealing is AES-256-GCM.
 */

export class CryptoError extends Data.TaggedError("CryptoError")<{
  readonly operation: string;
  readonly message: string;
}> {}

/** A freshly minted bearer token: the secret to hand out once, and the digest to store. */
export interface MintedToken {
  /** Returned to the caller and never persisted. */
  readonly token: string;
  /** SHA-256 of the token, hex encoded. What a later request is matched against. */
  readonly tokenHash: string;
}

export interface ICrypto {
  /** A new identifier. Random, not sequential: ids appear in URLs and must not be enumerable. */
  uuid(): EffectGen<string, never>;
  /** 32 bytes of randomness, base64url encoded, with its digest. */
  mintToken(prefix: string): EffectGen<MintedToken, never>;
  /** Hex SHA-256, used to look a presented token up without storing it. */
  digest(value: string): EffectGen<string, never>;
  /**
   * Compares two digests without leaking where they first differ. Both arguments are already hashes,
   * so this guards the comparison rather than the secret.
   */
  digestsMatch(left: string, right: string): boolean;
  /** AES-256-GCM, returning `<base64url nonce>.<base64url ciphertext>`. */
  seal(key: Uint8Array, plaintext: string): EffectGen<string, CryptoError>;
  open(key: Uint8Array, sealed: string): EffectGen<string, CryptoError>;
}
