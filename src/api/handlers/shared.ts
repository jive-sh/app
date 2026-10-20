import { Effect, Option } from "effect";
import { effunct, type EffectGen } from "effective-modules";
import { appModules, type AppModules } from "../../modules";
import type { CryptoError } from "../../modules/crypto/interface";
import type { DatabaseError } from "../../modules/database/interface";
import type { KeyValueError } from "../../modules/kv/interface";
import type { MissingSecret } from "../../modules/secrets/interface";
import type { SqlError } from "../../modules/sql/interface";
import type { CallerShape, StepUp } from "../contract";
import { Forbidden, NotFound } from "../contract";

/**
 * What every handler is built from: a way to run module code, a way to drop infrastructure failures out
 * of the API's error channel, and the two authority checks that decide whether a request proceeds.
 */

/**
 * Failures that are faults rather than answers. None of them is in any endpoint's declared errors,
 * because a caller can do nothing with them and their text can name internal structures.
 */
export type Internal = DatabaseError | SqlError | KeyValueError | CryptoError | MissingSecret;

const INTERNAL_TAGS = new Set(["DatabaseError", "SqlError", "KeyValueError", "CryptoError", "MissingSecret"]);

const isInternal = (error: unknown): error is Internal =>
  typeof error === "object" && error !== null && "_tag" in error
  && INTERNAL_TAGS.has((error as { readonly _tag: string })._tag);

/**
 * Runs a handler body, turning infrastructure failures into defects. The resulting error channel is
 * exactly what the endpoint declares, so adding a database call to a handler can never silently widen
 * what the API says it can return.
 */
export const handler = <Yielded extends Effect.Effect<unknown, unknown, any>, A>(
  body: () => Generator<Yielded, A, never>,
): Effect.Effect<A, Exclude<Effect.Error<Yielded>, Internal>, Effect.Services<Yielded>> =>
  Effect.catchIf(
    effunct(body)() as Effect.Effect<A, Effect.Error<Yielded>, Effect.Services<Yielded>>,
    isInternal,
    (error) => Effect.die(error),
  ) as Effect.Effect<A, Exclude<Effect.Error<Yielded>, Internal>, Effect.Services<Yielded>>;

/**
 * Lifts a module call into an `Effect` so its error channel can be mapped. Module methods are
 * generators, which `yield*` consumes directly; only transforming their errors needs this.
 */
export const lift = <A, E, R>(body: () => EffectGen<A, E, R>): Effect.Effect<A, E, R> =>
  effunct(body)() as Effect.Effect<A, E, R>;

/**
 * A session belongs to one project. A request naming a different one is reported as missing rather than
 * forbidden: whether a project exists is not something an unrelated caller should be able to learn.
 */
export function* requireProject(caller: CallerShape, projectId: string): EffectGen<void, NotFound, never> {
  if (caller.projectId !== projectId) {
    return yield* Effect.fail(new NotFound({ message: `No project ${projectId}` }));
  }
}

/**
 * Changing a project — its members, integrations, connections, or sessions — is the owner's to do, and
 * only in person.
 *
 * The actor check is not redundant with the role check. A session's role comes from the membership of the
 * account that issued it, so an agent token minted by an owner would otherwise carry the owner's
 * authority and be able to add members or mint further tokens. An agent holds grants over integrations;
 * it does not hold authority over the project that granted them.
 */
export function* requireOwner(caller: CallerShape, projectId: string): EffectGen<void, NotFound | Forbidden, never> {
  yield* requireProject(caller, projectId);
  if (caller.actorKind !== "account") {
    return yield* Effect.fail(new Forbidden({ message: "Only a person can change a project" }));
  }
  if (caller.role !== "owner") {
    return yield* Effect.fail(new Forbidden({ message: "This requires the project's owner" }));
  }
}

/**
 * Verifies a step-up signature against the statement the server itself derived from this request.
 *
 * Three things have to hold, and all three are checked here rather than trusted: the challenge was
 * issued for this account, it was issued for *this* statement, and the assertion verifies against a
 * passkey the account actually holds. Because the statement is recomputed from the request, a client
 * that showed its user something other than what it is doing fails the hash comparison.
 */
export function* requireStepUp(
  caller: CallerShape,
  statement: string,
  stepUp: StepUp,
): EffectGen<
  void,
  Forbidden | Internal,
  AppModules.Crypto | AppModules.Challenges | AppModules.Accounts | AppModules.WebAuthn
> {
  const crypto = yield* appModules.Crypto;
  const challenges = yield* appModules.Challenges;
  const accounts = yield* appModules.Accounts;
  const webAuthn = yield* appModules.WebAuthn;

  const statementHash = yield* crypto.digest(statement);
  yield* Effect.mapError(
    effunct(function* () {
      return yield* challenges.consume(stepUp.challenge, {
        purpose: "step-up",
        accountId: caller.accountId,
        statementHash,
      });
    })(),
    (error) => error._tag === "ChallengeRejected"
      ? new Forbidden({ message: `Step-up rejected: ${error.reason}` })
      : error,
  );

  const credentialId = credentialIdOf(stepUp.response);
  if (credentialId === undefined) {
    return yield* Effect.fail(new Forbidden({ message: "Step-up response names no credential" }));
  }

  const found = yield* accounts.byCredentialId(credentialId);
  if (Option.isNone(found) || found.value.account.accountId !== caller.accountId) {
    return yield* Effect.fail(new Forbidden({ message: "Step-up used a passkey this account does not hold" }));
  }

  yield* Effect.mapError(
    effunct(function* () {
      yield* webAuthn.verifyAuthentication({
        response: stepUp.response,
        challenge: stepUp.challenge,
        credential: found.value.passkey,
      });
    })(),
    (error) => error._tag === "CeremonyFailed"
      ? new Forbidden({ message: error.message })
      : error,
  );
}

/** The credential id a WebAuthn response carries, without trusting the rest of its shape. */
export const credentialIdOf = (response: unknown): string | undefined => {
  if (typeof response !== "object" || response === null || !("id" in response)) return undefined;
  const id = (response as { readonly id: unknown }).id;
  return typeof id === "string" && id.length > 0 ? id : undefined;
};
