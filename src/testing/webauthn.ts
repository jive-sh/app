import { Effect } from "effect";
import { implementing, type EffectGen } from "effective-modules";
import { appModules } from "../modules";
import type { IWebAuthn, StoredCredential } from "../modules/webauthn/interface";
import { CeremonyFailed } from "../modules/webauthn/interface";

/**
 * A WebAuthn module that accepts any assertion for a credential whose id starts with `test-`.
 *
 * It exists because a real ceremony needs an authenticator and a person to touch it, and because what is
 * worth testing around it is everything else: that challenges are single-use, that a signature is bound
 * to one statement, and that authority is checked before any of it. So this fake deliberately verifies
 * nothing — the tests that matter would pass just as well with a real authenticator, and fail for the
 * same reasons.
 *
 * The options it returns echo the challenge verbatim, which is exactly what the real module produces: it
 * hands the challenge to the library as raw bytes, and the library's base64url of those bytes is the
 * string we issued. An earlier version passed the string instead, and the two diverged — so this fake
 * matching the real encoding is load-bearing, not incidental.
 */
export class FakeWebAuthnImpl extends implementing(appModules.WebAuthn) implements IWebAuthn {
  *registrationOptions(input: {
    readonly challenge: string;
    readonly accountId: string;
    readonly username: string;
    readonly exclude: ReadonlyArray<string>;
  }): EffectGen<unknown, CeremonyFailed> {
    return { challenge: input.challenge, user: { id: input.accountId, name: input.username }, excludeCredentials: input.exclude };
  }

  *verifyRegistration(input: {
    readonly response: unknown;
    readonly challenge: string;
  }): EffectGen<StoredCredential, CeremonyFailed> {
    const credentialId = idOf(input.response);
    if (credentialId === undefined) {
      return yield* Effect.fail(new CeremonyFailed({ message: "No credential id in the response" }));
    }
    return { credentialId, publicKey: `public-key-for-${credentialId}` };
  }

  *authenticationOptions(input: {
    readonly challenge: string;
    readonly allow: ReadonlyArray<string>;
  }): EffectGen<unknown, CeremonyFailed> {
    return { challenge: input.challenge, allowCredentials: input.allow };
  }

  *verifyAuthentication(input: {
    readonly response: unknown;
    readonly challenge: string;
    readonly credential: StoredCredential;
  }): EffectGen<void, CeremonyFailed> {
    if (idOf(input.response) !== input.credential.credentialId) {
      return yield* Effect.fail(new CeremonyFailed({ message: "The assertion names a different credential" }));
    }
  }
}

const idOf = (response: unknown): string | undefined => {
  if (typeof response !== "object" || response === null || !("id" in response)) return undefined;
  const id = (response as { readonly id: unknown }).id;
  return typeof id === "string" && id.startsWith("test-") ? id : undefined;
};
