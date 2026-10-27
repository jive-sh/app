import { Effect } from "effect";
import { implementing, type EffectGen } from "effective-modules";
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from "@simplewebauthn/server";
import { appModules } from "../index";
import { fromBase64Url, toBase64Url } from "../crypto/impl";
import type { MissingSecret } from "../secrets/interface";
import type { IWebAuthn, StoredCredential } from "./interface";
import { CeremonyFailed } from "./interface";

/**
 * WebAuthn through `@simplewebauthn/server`, which runs on Workers because it uses only Web Crypto.
 *
 * Two settings are deliberate. `residentKey: "required"` makes every passkey discoverable, so signing
 * in needs no username first. `userVerification: "required"` means the authenticator proves a person
 * was present and verified — without it a step-up signature would prove possession of a device rather
 * than consent from its owner.
 */
export class WebAuthnImpl extends implementing(appModules.WebAuthn).uses(appModules.Secrets) implements IWebAuthn {
  *registrationOptions(input: {
    readonly challenge: string;
    readonly accountId: string;
    readonly username: string;
    readonly exclude: ReadonlyArray<string>;
  }): EffectGen<unknown, CeremonyFailed | MissingSecret> {
    const config = yield* this.dependencies.Secrets.webAuthn();
    return yield* Effect.tryPromise({
      try: () => generateRegistrationOptions({
        rpID: config.relyingPartyId,
        rpName: config.relyingPartyName,
        userName: input.username,
        // The account id is the WebAuthn user handle, which is what an authenticator returns during a
        // usernameless sign-in — so it has to be the id we can look an account up by.
        userID: new TextEncoder().encode(input.accountId),
        // Passed as bytes, not as the string. Given a string the library base64url-encodes its UTF-8
        // bytes, so the challenge the browser sees would differ from the one we issued — and neither the
        // lookup on the way back nor the comparison against the client data would match.
        challenge: fromBase64Url(input.challenge) as Uint8Array<ArrayBuffer>,
        attestationType: "none",
        excludeCredentials: input.exclude.map((id) => ({ id })),
        authenticatorSelection: { residentKey: "required", userVerification: "required" },
      }),
      catch: failed("registration options"),
    });
  }

  *verifyRegistration(input: {
    readonly response: unknown;
    readonly challenge: string;
  }): EffectGen<StoredCredential, CeremonyFailed | MissingSecret> {
    const config = yield* this.dependencies.Secrets.webAuthn();
    const verification = yield* Effect.tryPromise({
      try: () => verifyRegistrationResponse({
        response: input.response as never,
        expectedChallenge: input.challenge,
        expectedOrigin: [...config.allowedOrigins],
        expectedRPID: config.relyingPartyId,
        requireUserVerification: true,
      }),
      catch: failed("registration"),
    });
    if (!verification.verified) {
      return yield* Effect.fail(new CeremonyFailed({ message: "The passkey could not be verified" }));
    }
    const { credential } = verification.registrationInfo;
    return { credentialId: credential.id, publicKey: toBase64Url(credential.publicKey) };
  }

  *authenticationOptions(input: {
    readonly challenge: string;
    readonly allow: ReadonlyArray<string>;
  }): EffectGen<unknown, CeremonyFailed | MissingSecret> {
    const config = yield* this.dependencies.Secrets.webAuthn();
    const options = yield* Effect.tryPromise({
      try: () => generateAuthenticationOptions({
        rpID: config.relyingPartyId,
        // Bytes rather than a string, for the same reason as registration above.
        challenge: fromBase64Url(input.challenge) as Uint8Array<ArrayBuffer>,
        allowCredentials: input.allow.map((id) => ({ id })),
        userVerification: "required",
      }),
      catch: failed("authentication options"),
    });
    // The library returns `extensions: undefined`, which the API's JSON encoding of `options` refuses, so
    // `/api/auth/session/options` answered 400 and nobody could sign in. Dropping undefined fields is what
    // JSON would do on the wire anyway.
    return JSON.parse(JSON.stringify(options)) as unknown;
  }

  *verifyAuthentication(input: {
    readonly response: unknown;
    readonly challenge: string;
    readonly credential: StoredCredential;
  }): EffectGen<void, CeremonyFailed | MissingSecret> {
    const config = yield* this.dependencies.Secrets.webAuthn();
    const verification = yield* Effect.tryPromise({
      try: () => verifyAuthenticationResponse({
        response: input.response as never,
        expectedChallenge: input.challenge,
        expectedOrigin: [...config.allowedOrigins],
        expectedRPID: config.relyingPartyId,
        requireUserVerification: true,
        credential: {
          id: input.credential.credentialId,
          publicKey: fromBase64Url(input.credential.publicKey) as Uint8Array<ArrayBuffer>,
          // Deliberately fixed at zero: see `Passkeys` in the schema for why no counter is kept.
          counter: 0,
        },
      }),
      catch: failed("authentication"),
    });
    if (!verification.verified) {
      return yield* Effect.fail(new CeremonyFailed({ message: "The assertion could not be verified" }));
    }
  }
}

/** Library failures are summarised rather than forwarded: their text can name internal structures. */
const failed = (ceremony: string) => (cause: unknown): CeremonyFailed =>
  new CeremonyFailed({ message: `WebAuthn ${ceremony} failed: ${cause instanceof Error ? cause.message : String(cause)}` });
