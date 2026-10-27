import { Effect, Option } from "effect";
import { HttpApiBuilder } from "effect/unstable/httpapi";
import { appModules } from "../../modules";
import { api, BadRequest, CeremonyRejected, Conflict, NotFound } from "../contract";
import { PERSON_SESSION_TTL_SECONDS } from "../../modules/sessions/interface";
import { credentialIdOf, handler, lift } from "./shared";

/**
 * Registration and sign-in. A person's own session lasts `PERSON_SESSION_TTL_SECONDS`; agent and pipeline
 * sessions set their own lifetime when they are minted.
 *
 * Either ceremony may also approve a sign-in request (`signInRequestId`), so the program waiting on it gets a
 * session from this same passkey touch. The request is checked before the ceremony, so an unusable one fails
 * without spending the person's passkey prompt on it.
 */

export const authHandlers = HttpApiBuilder.group(api, "auth", (handlers) => handlers
  .handle("registrationOptions", () => handler(function* () {
    const accounts = yield* appModules.Accounts;
    const challenges = yield* appModules.Challenges;
    const crypto = yield* appModules.Crypto;
    const naming = yield* appModules.Naming;
    const webAuthn = yield* appModules.WebAuthn;

    // The account id is settled here, before the account exists, because it is also the WebAuthn user handle
    // the authenticator stores, and because the handle is derived from it. Both are carried on the challenge
    // rather than in the request, so the account that gets created is the one these options were issued for.
    //
    // A derived handle can collide, so a fresh id is drawn until one is free. Ids are random and the name
    // space is large, so this effectively never loops; the bound exists so that a full namespace fails
    // loudly rather than spinning.
    let accountId = yield* crypto.uuid();
    let username = yield* naming.usernameFor(accountId);
    for (let attempt = 0; attempt < 8 && Option.isSome(yield* accounts.byUsername(username)); attempt += 1) {
      accountId = yield* crypto.uuid();
      username = yield* naming.usernameFor(accountId);
    }
    if (Option.isSome(yield* accounts.byUsername(username))) {
      return yield* Effect.fail(new Conflict({ message: "Could not derive a free handle for a new account" }));
    }

    const challenge = yield* challenges.issue({
      purpose: "registration",
      accountId,
      username,
    });
    // Failing to *build* options is a configuration fault, not something a caller did: an unusable
    // relying party id or a broken library cannot be fixed by retrying with a different request.
    const options = yield* Effect.orDie(lift(() => webAuthn.registrationOptions({
      challenge,
      accountId,
      username,
      exclude: [],
    })));
    return { options };
  }))

  .handle("register", ({ payload }) => handler(function* () {
    const accounts = yield* appModules.Accounts;
    const challenges = yield* appModules.Challenges;
    const crypto = yield* appModules.Crypto;
    const projects = yield* appModules.Projects;
    const sessions = yield* appModules.Sessions;
    const webAuthn = yield* appModules.WebAuthn;

    const binding = yield* Effect.mapError(
      lift(() => challenges.consume(payload.challenge, { purpose: "registration" })),
      (error) => error._tag === "ChallengeRejected"
        ? new CeremonyRejected({ message: `Challenge ${error.reason}` })
        : error,
    );
    const accountId = binding.accountId;
    const username = binding.username;
    if (accountId === undefined || username === undefined) {
      return yield* Effect.fail(new BadRequest({ message: "That challenge was not issued for a registration" }));
    }
    yield* requireUsableSignInRequest(payload.signInRequestId);

    const credential = yield* Effect.mapError(
      lift(() => webAuthn.verifyRegistration({
        response: payload.response,
        challenge: payload.challenge,
      })),
      (error) => error._tag === "CeremonyFailed" ? new CeremonyRejected({ message: error.message }) : error,
    );

    if (Option.isSome(yield* accounts.byUsername(username))) {
      return yield* Effect.fail(new Conflict({ message: `Username ${username} is taken` }));
    }
    if (Option.isSome(yield* accounts.byCredentialId(credential.credentialId))) {
      return yield* Effect.fail(new Conflict({ message: "That passkey is already registered" }));
    }

    // Every account gets a project at once: an account with none can hold no integration, so there is no
    // useful state in between. The nickname follows the username, with the project's own id disambiguating
    // the rare case where that name is already taken by a project.
    const projectId = yield* crypto.uuid();
    const preferred = username;
    const nickname = Option.isSome(yield* projects.byNickname(preferred))
      ? `${username}-${projectId.slice(0, 8)}`
      : preferred;

    const accountWrites = accounts.createWrites({ accountId, username });
    const passkeyWrites = accounts.addPasskeyWrites({
      accountId,
      credentialId: credential.credentialId,
      publicKey: credential.publicKey,
    });
    const projectWrites = projects.createWrites({ projectId, nickname, ownerAccountId: accountId });
    const sessionWrites = yield* sessions.issueWrites({
      sessionId: yield* crypto.uuid(),
      projectId,
      actorKind: "account",
      actorId: accountId,
      issuedByAccountId: accountId,
      expiresInSeconds: PERSON_SESSION_TTL_SECONDS,
      grants: [],
    });

    // One unit. Registration writes an account, a passkey, a project, a membership and a session, and every
    // partial outcome is unusable: an account with no passkey can never be signed into, and its username is
    // taken, so the person cannot even retry. The checks above stay outside the batch — they are what turns
    // a likely conflict into a 409 rather than a 500, while the unique constraints remain the real guard.
    yield* (yield* appModules.Database).batch([
      ...accountWrites.plans,
      ...passkeyWrites.plans,
      ...projectWrites.plans,
      ...sessionWrites.plans,
    ]);
    yield* approveSignInRequest(payload.signInRequestId, { accountId, projectId });

    return {
      account: accountWrites.record,
      project: projectWrites.record,
      session: { token: sessionWrites.token, session: sessionWrites.record },
    };
  }))

  .handle("signInOptions", () => handler(function* () {
    const challenges = yield* appModules.Challenges;
    const webAuthn = yield* appModules.WebAuthn;
    const challenge = yield* challenges.issue({ purpose: "sign-in" });
    // No credential list: the passkeys are discoverable, so the authenticator offers whatever it holds
    // for this relying party and the server learns who is signing in from the assertion.
    const options = yield* Effect.orDie(lift(() => webAuthn.authenticationOptions({ challenge, allow: [] })));
    return { options };
  }))

  .handle("signIn", ({ payload }) => handler(function* () {
    const accounts = yield* appModules.Accounts;
    const challenges = yield* appModules.Challenges;
    const crypto = yield* appModules.Crypto;
    const projects = yield* appModules.Projects;
    const sessions = yield* appModules.Sessions;
    const webAuthn = yield* appModules.WebAuthn;

    yield* requireUsableSignInRequest(payload.signInRequestId);
    yield* Effect.mapError(
      lift(() => challenges.consume(payload.challenge, { purpose: "sign-in" })),
      (error) => error._tag === "ChallengeRejected"
        ? new CeremonyRejected({ message: `Challenge ${error.reason}` })
        : error,
    );

    const credentialId = credentialIdOf(payload.response);
    if (credentialId === undefined) {
      return yield* Effect.fail(new BadRequest({ message: "The assertion names no credential" }));
    }
    const found = yield* accounts.byCredentialId(credentialId);
    if (Option.isNone(found)) {
      // Deliberately the same answer as a wrong signature: whether a credential is known is not
      // something an unauthenticated caller should learn.
      return yield* Effect.fail(new CeremonyRejected({ message: "That passkey is not registered" }));
    }

    yield* Effect.mapError(
      lift(() => webAuthn.verifyAuthentication({
        response: payload.response,
        challenge: payload.challenge,
        credential: found.value.passkey,
      })),
      (error) => error._tag === "CeremonyFailed" ? new CeremonyRejected({ message: error.message }) : error,
    );

    const accountId = found.value.account.accountId;
    const memberships = yield* projects.membershipsOf(accountId);
    const chosen = payload.projectId === undefined
      ? memberships[0]
      : memberships.find((membership) => membership.project.projectId === payload.projectId);
    if (chosen === undefined) {
      return yield* Effect.fail(new NotFound({ message: "No such project for this account" }));
    }

    yield* approveSignInRequest(payload.signInRequestId, { accountId, projectId: chosen.project.projectId });
    const sessionId = yield* crypto.uuid();
    return yield* sessions.issue({
      sessionId,
      projectId: chosen.project.projectId,
      actorKind: "account",
      actorId: accountId,
      issuedByAccountId: accountId,
      expiresInSeconds: PERSON_SESSION_TTL_SECONDS,
      grants: [],
    });
  })));

const unusableSignInRequest = () => new NotFound({ message: "No such sign-in request, or it has expired or been used" });

/** Fails before the ceremony when the request it would approve can no longer be approved. */
function* requireUsableSignInRequest(maybeRequestId: string | undefined) {
  if (maybeRequestId === undefined) return;
  const maybeState = yield* (yield* appModules.SignInRequests).describe(maybeRequestId);
  if (Option.isNone(maybeState) || maybeState.value.status !== "pending") return yield* Effect.fail(unusableSignInRequest());
}

function* approveSignInRequest(maybeRequestId: string | undefined, approval: { readonly accountId: string; readonly projectId: string }) {
  if (maybeRequestId === undefined) return;
  const requests = yield* appModules.SignInRequests;
  yield* Effect.mapError(
    lift(() => requests.approve({ requestId: maybeRequestId, ...approval })),
    (error) => error._tag === "SignInRequestUnusable" ? unusableSignInRequest() : error,
  );
}
