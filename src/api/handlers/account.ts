import { Effect, Option } from "effect";
import { HttpApiBuilder } from "effect/unstable/httpapi";
import { appModules } from "../../modules";
import { api, Caller, CeremonyRejected, Conflict, NotFound, statements } from "../contract";
import { handler, lift, requireStepUp } from "./shared";

export const accountHandlers = HttpApiBuilder.group(api, "account", (handlers) => handlers
  .handle("get", () => handler(function* () {
    const caller = yield* Caller;
    const accounts = yield* appModules.Accounts;

    const account = yield* accounts.byId(caller.accountId);
    if (Option.isNone(account)) {
      // The session resolved against this account a moment ago, so its absence now is a fault.
      return yield* Effect.die(new Error(`Session ${caller.sessionId} has no account`));
    }
    return { account: account.value, passkeys: yield* accounts.passkeys(caller.accountId) };
  }))

  .handle("addPasskeyOptions", () => handler(function* () {
    const caller = yield* Caller;
    const accounts = yield* appModules.Accounts;
    const challenges = yield* appModules.Challenges;
    const webAuthn = yield* appModules.WebAuthn;

    const existing = yield* accounts.passkeys(caller.accountId);
    const challenge = yield* challenges.issue({
      purpose: "registration",
      accountId: caller.accountId,
      username: caller.username,
    });
    const options = yield* Effect.orDie(lift(() => webAuthn.registrationOptions({
      challenge,
      accountId: caller.accountId,
      username: caller.username,
      // Excluding what the account already holds is what makes an authenticator decline to enrol the
      // same key twice, instead of silently producing a duplicate.
      exclude: existing.map((passkey) => passkey.credentialId),
    })));
    return { options };
  }))

  .handle("addPasskey", ({ payload }) => handler(function* () {
    const caller = yield* Caller;
    const accounts = yield* appModules.Accounts;
    const challenges = yield* appModules.Challenges;
    const webAuthn = yield* appModules.WebAuthn;

    yield* requireStepUp(caller, statements.addPasskey({ username: caller.username }), payload.stepUp);

    yield* Effect.mapError(
      lift(() => challenges.consume(payload.challenge, { purpose: "registration", accountId: caller.accountId })),
      (error) => error._tag === "ChallengeRejected"
        ? new CeremonyRejected({ message: `Challenge ${error.reason}` })
        : error,
    );
    const credential = yield* Effect.mapError(
      lift(() => webAuthn.verifyRegistration({ response: payload.response, challenge: payload.challenge })),
      (error) => error._tag === "CeremonyFailed" ? new CeremonyRejected({ message: error.message }) : error,
    );

    const already = yield* accounts.byCredentialId(credential.credentialId);
    if (Option.isSome(already)) {
      return yield* Effect.fail(new Conflict({ message: "That passkey is already registered" }));
    }
    return yield* accounts.addPasskey({
      accountId: caller.accountId,
      credentialId: credential.credentialId,
      publicKey: credential.publicKey,
    });
  }))

  .handle("removePasskey", ({ params, payload }) => handler(function* () {
    const caller = yield* Caller;
    const accounts = yield* appModules.Accounts;

    yield* requireStepUp(
      caller,
      statements.removePasskey({ username: caller.username, credentialId: params.credentialId }),
      payload.stepUp,
    );

    const active = yield* accounts.passkeys(caller.accountId);
    if (!active.some((passkey) => passkey.credentialId === params.credentialId)) {
      return yield* Effect.fail(new NotFound({ message: `No passkey ${params.credentialId}` }));
    }
    const removed = yield* accounts.revokePasskey({ accountId: caller.accountId, credentialId: params.credentialId });
    if (!removed) {
      // An account with no passkey can never be signed into again, and there is no password or email to
      // recover through. Refusing the last one is the only thing standing between a person and that.
      return yield* Effect.fail(new Conflict({
        message: "This is the account's only passkey. Add another before removing this one.",
      }));
    }
  })));
