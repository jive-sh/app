import { Option, pipe } from "effect";
import { Query } from "effect-qb";
import { implementing, type EffectGen } from "effective-modules";
import type { ProjectRole } from "../../api/contract";
import { appModules } from "../index";
import type { DatabaseError } from "../database/interface";
import { Accounts, ProjectMembers, Projects } from "../database/schema";
import type { IProjects, MemberRecord, ProjectRecord } from "./interface";
import type { Writes } from "../accounts/interface";

const projectColumns = {
  projectId: Projects.project_id,
  nickname: Projects.nickname,
  createdAt: Projects.created_at,
};

export class ProjectsImpl extends implementing(appModules.Projects)
  .uses(appModules.Database)
  implements IProjects {

  *create(input: {
    readonly projectId: string;
    readonly nickname: string;
    readonly ownerAccountId: string;
  }): EffectGen<Option.Option<ProjectRecord>, DatabaseError> {
    if (Option.isSome(yield* this.byNickname(input.nickname))) return Option.none();

    const writes = this.createWrites(input);
    yield* this.dependencies.Database.batch(writes.plans);
    return Option.some(writes.record);
  }

  createWrites(input: {
    readonly projectId: string;
    readonly nickname: string;
    readonly ownerAccountId: string;
  }): Writes<ProjectRecord> {
    const createdAt = new Date().toISOString();
    return {
      record: { projectId: input.projectId, nickname: input.nickname, createdAt },
      // The project and its first membership are one unit: a project with no owner cannot be administered,
      // so there is no state in between worth being able to observe — or to be left in by a failure.
      plans: [
        Query.insert(Projects, {
          project_id: input.projectId,
          nickname: input.nickname,
          created_at: createdAt,
        }),
        Query.insert(ProjectMembers, {
          project_id: input.projectId,
          account_id: input.ownerAccountId,
          role: "owner",
          created_at: createdAt,
        }),
      ],
    };
  }

  *byNickname(nickname: string): EffectGen<Option.Option<ProjectRecord>, DatabaseError> {
    return yield* this.dependencies.Database.queryOne(pipe(
      Query.select(projectColumns),
      Query.from(Projects),
      Query.where(Query.eq(Projects.nickname, nickname)),
    ));
  }

  *byId(projectId: string): EffectGen<Option.Option<ProjectRecord>, DatabaseError> {
    return yield* this.dependencies.Database.queryOne(pipe(
      Query.select(projectColumns),
      Query.from(Projects),
      Query.where(Query.eq(Projects.project_id, projectId)),
    ));
  }

  *membershipsOf(accountId: string): EffectGen<ReadonlyArray<{
    readonly project: ProjectRecord;
    readonly role: ProjectRole;
  }>, DatabaseError> {
    const rows = yield* this.dependencies.Database.query(pipe(
      Query.select({
        projectId: Projects.project_id,
        nickname: Projects.nickname,
        createdAt: Projects.created_at,
        role: ProjectMembers.role,
        joinedAt: ProjectMembers.created_at,
      }),
      Query.from(ProjectMembers),
      Query.innerJoin(Projects, Query.eq(ProjectMembers.project_id, Projects.project_id)),
      Query.where(Query.eq(ProjectMembers.account_id, accountId)),
      Query.orderBy(ProjectMembers.created_at, "asc"),
    ));
    return rows.map((row) => ({
      project: { projectId: row.projectId, nickname: row.nickname, createdAt: row.createdAt },
      role: row.role as ProjectRole,
    }));
  }

  *roleOf(input: { readonly projectId: string; readonly accountId: string }): EffectGen<Option.Option<ProjectRole>, DatabaseError> {
    const row = yield* this.dependencies.Database.queryOne(pipe(
      Query.select({ role: ProjectMembers.role }),
      Query.from(ProjectMembers),
      Query.where(Query.and(
        Query.eq(ProjectMembers.project_id, input.projectId),
        Query.eq(ProjectMembers.account_id, input.accountId),
      )),
    ));
    return Option.map(row, (found) => found.role as ProjectRole);
  }

  *members(projectId: string): EffectGen<ReadonlyArray<MemberRecord>, DatabaseError> {
    const rows = yield* this.dependencies.Database.query(pipe(
      Query.select({
        accountId: Accounts.account_id,
        username: Accounts.username,
        role: ProjectMembers.role,
      }),
      Query.from(ProjectMembers),
      Query.innerJoin(Accounts, Query.eq(ProjectMembers.account_id, Accounts.account_id)),
      Query.where(Query.eq(ProjectMembers.project_id, projectId)),
      Query.orderBy(Accounts.username, "asc"),
    ));
    return rows.map((row) => ({ accountId: row.accountId, username: row.username, role: row.role as ProjectRole }));
  }

  *addMember(input: {
    readonly projectId: string;
    readonly accountId: string;
    readonly role: ProjectRole;
  }): EffectGen<Option.Option<MemberRecord>, DatabaseError> {
    const existing = yield* this.roleOf({ projectId: input.projectId, accountId: input.accountId });
    if (Option.isSome(existing)) return Option.none();

    const account = yield* this.dependencies.Database.queryOne(pipe(
      Query.select({ username: Accounts.username }),
      Query.from(Accounts),
      Query.where(Query.eq(Accounts.account_id, input.accountId)),
    ));
    if (Option.isNone(account)) return Option.none();

    yield* this.dependencies.Database.mutate(Query.insert(ProjectMembers, {
      project_id: input.projectId,
      account_id: input.accountId,
      role: input.role,
      created_at: new Date().toISOString(),
    }));
    return Option.some({ accountId: input.accountId, username: account.value.username, role: input.role });
  }

  *removeMember(input: { readonly projectId: string; readonly accountId: string }): EffectGen<boolean, DatabaseError> {
    const current = yield* this.members(input.projectId);
    const target = current.find((member) => member.accountId === input.accountId);
    if (target === undefined) return false;
    if (target.role === "owner" && current.filter((member) => member.role === "owner").length <= 1) return false;

    yield* this.dependencies.Database.mutate(pipe(
      Query.delete(ProjectMembers),
      Query.where(Query.and(
        Query.eq(ProjectMembers.project_id, input.projectId),
        Query.eq(ProjectMembers.account_id, input.accountId),
      )),
    ));
    return true;
  }
}
