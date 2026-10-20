import { Effect, Option } from "effect";
import { HttpApiBuilder } from "effect/unstable/httpapi";
import { appModules } from "../../modules";
import { api, Caller, Conflict, Forbidden, NotFound, statements } from "../contract";
import { handler, requireOwner, requireProject, requireStepUp } from "./shared";
import type { EffectGen } from "effective-modules";
import type { AppModules } from "../../modules";
import type { CallerShape } from "../contract";
import type { DatabaseError } from "../../modules/database/interface";
import type { IntegrationRecord } from "../../modules/integrations/interface";

/**
 * Integrations and their connections. Every mutation here is both owner-only and step-up: these are the
 * calls that decide which code receives a credential and which credentials exist at all, and neither is
 * undone by revoking a token afterwards.
 */
export const integrationHandlers = HttpApiBuilder.group(api, "integrations", (handlers) => handlers
  .handle("list", ({ params }) => handler(function* () {
    const caller = yield* Caller;
    const integrations = yield* appModules.Integrations;
    yield* requireProject(caller, params.projectId);
    return yield* integrations.list(params.projectId);
  }))

  .handle("create", ({ params, payload }) => handler(function* () {
    const caller = yield* Caller;
    const crypto = yield* appModules.Crypto;
    const integrations = yield* appModules.Integrations;
    const projects = yield* appModules.Projects;

    yield* requireOwner(caller, params.projectId);

    const project = yield* projects.byId(params.projectId);
    if (Option.isNone(project)) {
      return yield* Effect.fail(new NotFound({ message: `No project ${params.projectId}` }));
    }
    yield* requireStepUp(caller, statements.createIntegration({
      project: project.value.nickname,
      name: payload.name,
      implementingPackage: `${payload.implementingPackageName}@${payload.implementingPackageTag}`,
    }), payload.stepUp);

    const type = yield* integrations.systemType(payload.typeName);
    if (Option.isNone(type)) {
      return yield* Effect.fail(new NotFound({ message: `No system type ${payload.typeName}` }));
    }

    const created = yield* integrations.create({
      integrationId: yield* crypto.uuid(),
      projectId: params.projectId,
      name: payload.name,
      typeName: payload.typeName,
      implementingPackageName: payload.implementingPackageName,
      implementingPackageTag: payload.implementingPackageTag,
    });
    if (Option.isNone(created)) {
      return yield* Effect.fail(new Conflict({ message: `Integration ${payload.name} already exists in this project` }));
    }
    return created.value;
  }))

  .handle("remove", ({ params, payload }) => handler(function* () {
    const caller = yield* Caller;
    const integrations = yield* appModules.Integrations;

    const { project, integration } = yield* locate(caller, params.projectId, params.integrationId);
    yield* requireStepUp(caller, statements.deleteIntegration({
      project: project.nickname,
      name: integration.name,
    }), payload.stepUp);

    yield* integrations.remove({ projectId: params.projectId, integrationId: params.integrationId });
  }))

  .handle("connections", ({ params }) => handler(function* () {
    const caller = yield* Caller;
    const integrations = yield* appModules.Integrations;

    yield* requireProject(caller, params.projectId);
    const integration = yield* integrations.byId({ projectId: params.projectId, integrationId: params.integrationId });
    if (Option.isNone(integration)) {
      return yield* Effect.fail(new NotFound({ message: `No integration ${params.integrationId}` }));
    }
    return yield* integrations.connections(params.integrationId);
  }))

  .handle("connect", ({ params, payload }) => handler(function* () {
    const caller = yield* Caller;
    const crypto = yield* appModules.Crypto;
    const integrations = yield* appModules.Integrations;

    const { project, integration } = yield* locate(caller, params.projectId, params.integrationId);
    yield* requireStepUp(caller, statements.connect({
      project: project.nickname,
      integration: integration.name,
      label: payload.metadata.label,
    }), payload.stepUp);

    return yield* integrations.connect({
      connectionId: yield* crypto.uuid(),
      integrationId: params.integrationId,
      metadata: payload.metadata,
      payload: payload.payload,
      // A personal connection is owned by whoever attached it; otherwise the project owns it and any
      // member's operations can act through it.
      ownerAccountId: payload.personal ? caller.accountId : null,
      createdByAccountId: caller.accountId,
      sessionExpiresAt: payload.sessionExpiresAt,
      sessionIsRenewable: payload.sessionIsRenewable,
    });
  }))

  .handle("disconnect", ({ params, payload }) => handler(function* () {
    const caller = yield* Caller;
    const integrations = yield* appModules.Integrations;

    const { project, integration } = yield* locate(caller, params.projectId, params.integrationId);
    yield* requireStepUp(caller, statements.disconnect({
      project: project.nickname,
      integration: integration.name,
      connectionId: params.connectionId,
    }), payload.stepUp);

    const disconnected = yield* integrations.disconnect({
      integrationId: params.integrationId,
      connectionId: params.connectionId,
    });
    if (!disconnected) {
      return yield* Effect.fail(new NotFound({ message: `No live connection ${params.connectionId}` }));
    }
  })));

/**
 * The checks every mutating endpoint here shares: the caller owns this project, and the integration
 * exists inside it. Both are needed before a statement can be built, because a statement names the
 * project and integration by the names a person would recognise.
 */
function* locate(
  caller: CallerShape,
  projectId: string,
  integrationId: string,
): EffectGen<
  { readonly project: { readonly nickname: string }; readonly integration: IntegrationRecord },
  NotFound | Forbidden | DatabaseError,
  AppModules.Projects | AppModules.Integrations
> {
  const integrations = yield* appModules.Integrations;
  const projects = yield* appModules.Projects;

  yield* requireOwner(caller, projectId);

  const project = yield* projects.byId(projectId);
  if (Option.isNone(project)) {
    return yield* Effect.fail(new NotFound({ message: `No project ${projectId}` }));
  }
  const integration = yield* integrations.byId({ projectId, integrationId });
  if (Option.isNone(integration)) {
    return yield* Effect.fail(new NotFound({ message: `No integration ${integrationId}` }));
  }
  return { project: project.value, integration: integration.value };
}
