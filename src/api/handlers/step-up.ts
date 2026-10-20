import { Effect } from "effect";
import { HttpApiBuilder } from "effect/unstable/httpapi";
import { appModules } from "../../modules";
import { api, Caller } from "../contract";
import { handler, lift } from "./shared";

/**
 * Issues a challenge bound to the statement a client is about to display.
 *
 * The statement arrives from the client, and that is safe because it is never trusted: the server stores
 * only its hash, and the endpoint that finally consumes the signature recomputes the statement from the
 * request it actually received. A client that displays one thing and does another produces a different
 * hash and is refused.
 */
export const stepUpHandlers = HttpApiBuilder.group(api, "stepUp", (handlers) => handlers
  .handle("options", ({ payload }) => handler(function* () {
    const caller = yield* Caller;
    const accounts = yield* appModules.Accounts;
    const challenges = yield* appModules.Challenges;
    const crypto = yield* appModules.Crypto;
    const webAuthn = yield* appModules.WebAuthn;

    const statementHash = yield* crypto.digest(payload.statement);
    const challenge = yield* challenges.issue({
      purpose: "step-up",
      accountId: caller.accountId,
      statementHash,
    });

    // Restricted to this account's own passkeys: a step-up is the account proving its own consent, not
    // any passkey proving someone's.
    const passkeys = yield* accounts.passkeys(caller.accountId);
    const options = yield* Effect.orDie(lift(() => webAuthn.authenticationOptions({
      challenge,
      allow: passkeys.map((passkey) => passkey.credentialId),
    })));
    return { options };
  })));
