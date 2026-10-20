import { Effect, Option } from "effect";
import { HttpApiBuilder } from "effect/unstable/httpapi";
import { appModules } from "../../modules";
import { api, Caller, Conflict, NotFound } from "../contract";
import { handler, requireOwner, requireProject } from "./shared";

export const projectHandlers = HttpApiBuilder.group(api, "projects", (handlers) => handlers
  .handle("list", () => handler(function* () {
    const caller = yield* Caller;
    const projects = yield* appModules.Projects;
    return yield* projects.membershipsOf(caller.accountId);
  }))

  .handle("create", ({ payload }) => handler(function* () {
    const caller = yield* Caller;
    const crypto = yield* appModules.Crypto;
    const projects = yield* appModules.Projects;

    // Creating a project is an account-level action, so a session scoped to one project may still make
    // another. Acting *inside* the new project needs a session scoped to it.
    const created = yield* projects.create({
      projectId: yield* crypto.uuid(),
      nickname: payload.nickname,
      ownerAccountId: caller.accountId,
    });
    if (Option.isNone(created)) {
      return yield* Effect.fail(new Conflict({ message: `Project ${payload.nickname} already exists` }));
    }
    return created.value;
  }))

  .handle("members", ({ params }) => handler(function* () {
    const caller = yield* Caller;
    const projects = yield* appModules.Projects;
    yield* requireProject(caller, params.projectId);
    return yield* projects.members(params.projectId);
  }))

  .handle("addMember", ({ params, payload }) => handler(function* () {
    const caller = yield* Caller;
    const accounts = yield* appModules.Accounts;
    const crypto = yield* appModules.Crypto;
    const projects = yield* appModules.Projects;

    yield* requireOwner(caller, params.projectId);

    const account = yield* accounts.byUsername(payload.username);
    if (Option.isNone(account)) {
      return yield* Effect.fail(new NotFound({ message: `No account ${payload.username}` }));
    }
    const added = yield* projects.addMember({
      projectId: params.projectId,
      accountId: account.value.accountId,
      role: payload.role,
    });
    if (Option.isNone(added)) {
      return yield* Effect.fail(new Conflict({ message: `${payload.username} is already a member` }));
    }
    return added.value;
  }))

  .handle("removeMember", ({ params }) => handler(function* () {
    const caller = yield* Caller;
    const projects = yield* appModules.Projects;

    yield* requireOwner(caller, params.projectId);

    const members = yield* projects.members(params.projectId);
    const target = members.find((member) => member.accountId === params.accountId);
    if (target === undefined) {
      return yield* Effect.fail(new NotFound({ message: `No member ${params.accountId}` }));
    }
    const removed = yield* projects.removeMember({ projectId: params.projectId, accountId: params.accountId });
    if (!removed) {
      return yield* Effect.fail(new Conflict({
        message: "This is the project's only owner. Promote another member before removing this one.",
      }));
    }
    // Sessions this person minted stop resolving as soon as the membership is gone, because every
    // resolution joins through it — there is nothing to sweep.
    yield* Effect.logInfo(`Removed ${target.username} from project ${params.projectId}`);
  })));
