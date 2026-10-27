import { Effect, Option } from "effect";
import { HttpApiBuilder } from "effect/unstable/httpapi";
import { appModules } from "../../modules";
import { PERSON_SESSION_TTL_SECONDS } from "../../modules/sessions/interface";
import { api, NotFound } from "../contract";
import { handler, lift } from "./shared";

/**
 * Signing in a program on a person's machine (see `signInRequests` in the contract). Opening and claiming need
 * no session: the claim secret is the program's credential. Approval is not here; it rides on the passkey
 * ceremony itself, in the sign-in and registration handlers.
 */

const unusable = () => new NotFound({ message: "No such sign-in request, or it has expired or been used" });

export const signInRequestHandlers = HttpApiBuilder.group(api, "signInRequests", (handlers) => handlers
  .handle("open", () => handler(function* () {
    const requests = yield* appModules.SignInRequests;
    const { websiteOrigin } = yield* (yield* appModules.Secrets).origins();
    const opened = yield* requests.open();
    return { ...opened, loginUrl: `${websiteOrigin}/login?request=${opened.requestId}` };
  }))

  .handle("describe", ({ params }) => handler(function* () {
    const requests = yield* appModules.SignInRequests;
    const maybeState = yield* requests.describe(params.requestId);
    if (Option.isNone(maybeState)) return yield* Effect.fail(unusable());
    return maybeState.value;
  }))

  .handle("claim", ({ params, payload }) => handler(function* () {
    const crypto = yield* appModules.Crypto;
    const projects = yield* appModules.Projects;
    const requests = yield* appModules.SignInRequests;
    const sessions = yield* appModules.Sessions;

    const outcome = yield* Effect.mapError(
      lift(() => requests.claim({ requestId: params.requestId, claimSecret: payload.claimSecret })),
      (error) => error._tag === "SignInRequestUnusable" ? unusable() : error,
    );
    if (outcome.status === "pending") return { status: "pending" } as const;

    // Membership is checked again at claim time: someone removed from the project after approving must not
    // get a session for it.
    const { accountId, projectId } = outcome.approval;
    if (Option.isNone(yield* projects.roleOf({ projectId, accountId }))) return yield* Effect.fail(unusable());
    const session = yield* sessions.issue({
      sessionId: yield* crypto.uuid(),
      projectId,
      actorKind: "account",
      actorId: accountId,
      issuedByAccountId: accountId,
      expiresInSeconds: PERSON_SESSION_TTL_SECONDS,
      grants: [],
    });
    return { status: "approved", session } as const;
  })));
