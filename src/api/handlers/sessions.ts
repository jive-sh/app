import { Effect, Option } from "effect";
import { HttpApiBuilder } from "effect/unstable/httpapi";
import { appModules } from "../../modules";
import { api, BadRequest, Caller, Forbidden, NotFound, statements } from "../contract";
import { handler, requireOwner, requireProject, requireStepUp } from "./shared";

/**
 * Sessions for agents and pipelines.
 *
 * Minting is owner-only and step-up: a token is authority to act on the project's credentials, and
 * issuing one is not undone by revoking it afterwards. Revoking, by contrast, needs neither — taking
 * authority away must never be harder than granting it.
 */

/** A day. Long enough for a release pipeline, short enough that a leaked token expires on its own. */
const MAX_TTL_SECONDS = 24 * 60 * 60;
const MIN_TTL_SECONDS = 60;

export const sessionHandlers = HttpApiBuilder.group(api, "sessions", (handlers) => handlers
  .handle("list", ({ params }) => handler(function* () {
    const caller = yield* Caller;
    const sessions = yield* appModules.Sessions;
    yield* requireProject(caller, params.projectId);
    return yield* sessions.list(params.projectId);
  }))

  .handle("mint", ({ params, payload }) => handler(function* () {
    const caller = yield* Caller;
    const crypto = yield* appModules.Crypto;
    const integrations = yield* appModules.Integrations;
    const projects = yield* appModules.Projects;
    const sessions = yield* appModules.Sessions;

    yield* requireOwner(caller, params.projectId);

    const project = yield* projects.byId(params.projectId);
    if (Option.isNone(project)) {
      return yield* Effect.fail(new NotFound({ message: `No project ${params.projectId}` }));
    }
    yield* requireStepUp(caller, statements.mintSession({
      project: project.value.nickname,
      actor: `${payload.actorKind}:${payload.actorId}`,
      grants: payload.grants.length,
    }), payload.stepUp);

    if (payload.actorKind === "account") {
      // An account session is something a person obtains by signing in, not something another session
      // hands out: that would be impersonation with a step-up stamped on it.
      return yield* Effect.fail(new BadRequest({ message: "Only agent and pipeline sessions can be minted" }));
    }
    if (payload.expiresInSeconds < MIN_TTL_SECONDS || payload.expiresInSeconds > MAX_TTL_SECONDS) {
      return yield* Effect.fail(new BadRequest({
        message: `expiresInSeconds must be between ${MIN_TTL_SECONDS} and ${MAX_TTL_SECONDS}`,
      }));
    }

    // Every grant has to name an integration in this project. Without this a session scoped to one
    // project could be handed authority over another project's credentials.
    const available = yield* integrations.list(params.projectId);
    const known = new Set(available.map((integration) => integration.integrationId));
    const unknown = payload.grants.filter((grant) => !known.has(grant.integrationId));
    if (unknown.length > 0) {
      return yield* Effect.fail(new BadRequest({
        message: `Not an integration of this project: ${unknown.map((grant) => grant.integrationId).join(", ")}`,
      }));
    }

    return yield* sessions.issue({
      sessionId: yield* crypto.uuid(),
      projectId: params.projectId,
      actorKind: payload.actorKind,
      actorId: payload.actorId,
      issuedByAccountId: caller.accountId,
      expiresInSeconds: payload.expiresInSeconds,
      grants: payload.grants,
    });
  }))

  .handle("revoke", ({ params }) => handler(function* () {
    const caller = yield* Caller;
    const sessions = yield* appModules.Sessions;

    yield* requireProject(caller, params.projectId);

    const live = yield* sessions.list(params.projectId);
    const target = live.find((session) => session.sessionId === params.sessionId);
    if (target === undefined) {
      return yield* Effect.fail(new NotFound({ message: `No live session ${params.sessionId}` }));
    }
    // An owner may revoke anything in the project; anyone else may revoke what they themselves minted,
    // including their own session.
    if (caller.role !== "owner" && target.issuedByAccountId !== caller.accountId) {
      return yield* Effect.fail(new Forbidden({ message: "That session was minted by someone else" }));
    }
    yield* sessions.revoke({ projectId: params.projectId, sessionId: params.sessionId });
  })));
