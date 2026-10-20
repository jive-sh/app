import { Effect, Option } from "effect";
import { HttpApiBuilder } from "effect/unstable/httpapi";
import { appModules } from "../../modules";
import { api, Caller, Conflict, statements } from "../contract";
import { handler, requireStepUp } from "./shared";

/**
 * The registry of external system types. Global rather than per-project, because a type names an
 * interface package and two projects naming the same package mean the same thing by it.
 *
 * Registration is step-up but not otherwise restricted, which is a known gap: any account can add a
 * type. It is recorded in `docs/api.md` rather than guarded by a role that does not exist yet.
 */
export const systemTypeHandlers = HttpApiBuilder.group(api, "systemTypes", (handlers) => handlers
  .handle("list", () => handler(function* () {
    const integrations = yield* appModules.Integrations;
    return yield* integrations.systemTypes();
  }))

  .handle("register", ({ payload }) => handler(function* () {
    const caller = yield* Caller;
    const integrations = yield* appModules.Integrations;

    yield* requireStepUp(caller, statements.registerSystemType({
      typeName: payload.typeName,
      interfacePackage: `${payload.interfacePackageName}@${payload.interfacePackageTag}`,
    }), payload.stepUp);

    const registered = yield* integrations.registerSystemType({
      typeName: payload.typeName,
      interfacePackageName: payload.interfacePackageName,
      interfacePackageTag: payload.interfacePackageTag,
    });
    if (Option.isNone(registered)) {
      return yield* Effect.fail(new Conflict({ message: `System type ${payload.typeName} is already registered` }));
    }
    return registered.value;
  })));
