import { Data } from "effect";
import type { EffectGen } from "effective-modules";
import type { MissingSecret } from "../secrets/interface";

/**
 * WebAuthn ceremonies. This module owns every call into the WebAuthn library and nothing else, so the
 * rest of the app deals in accounts and passkeys rather than attestation formats — and so the library
 * can be replaced without touching a handler.
 */

export class CeremonyFailed extends Data.TaggedError("CeremonyFailed")<{
  readonly message: string;
}> {}

/** A passkey as this app stores it. `publicKey` is base64url COSE. */
export interface StoredCredential {
  readonly credentialId: string;
  readonly publicKey: string;
}

export interface IWebAuthn {
  /**
   * Options for creating a passkey. `exclude` lists the account's existing credentials so an
   * authenticator refuses to enrol the same key twice.
   */
  registrationOptions(input: {
    readonly challenge: string;
    readonly accountId: string;
    readonly username: string;
    readonly exclude: ReadonlyArray<string>;
  }): EffectGen<unknown, CeremonyFailed | MissingSecret>;

  /** Verifies a creation response and returns the credential to store. */
  verifyRegistration(input: {
    readonly response: unknown;
    readonly challenge: string;
  }): EffectGen<StoredCredential, CeremonyFailed | MissingSecret>;

  /**
   * Options for proving possession of a passkey. `allow` is empty for a sign-in, where the
   * authenticator offers whatever it holds for this relying party, and is one credential for a step-up
   * by a known account.
   */
  authenticationOptions(input: {
    readonly challenge: string;
    readonly allow: ReadonlyArray<string>;
  }): EffectGen<unknown, CeremonyFailed | MissingSecret>;

  /** Verifies an assertion against a stored credential. Fails unless the signature is valid. */
  verifyAuthentication(input: {
    readonly response: unknown;
    readonly challenge: string;
    readonly credential: StoredCredential;
  }): EffectGen<void, CeremonyFailed | MissingSecret>;
}
