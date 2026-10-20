import type { Option } from "effect";
import type { EffectGen } from "effective-modules";
import type { ProjectRole } from "../../api/contract";
import type { DatabaseError } from "../database/interface";
import type { Writes } from "../accounts/interface";

/**
 * Projects and their membership. Authority over a project is read from here on every request that
 * changes one, never from the request body — a caller naming a project it does not belong to has to be
 * indistinguishable from naming one that does not exist.
 */

export interface ProjectRecord {
  readonly projectId: string;
  readonly nickname: string;
  readonly createdAt: string;
}

export interface MemberRecord {
  readonly accountId: string;
  readonly username: string;
  readonly role: ProjectRole;
}

export interface IProjects {
  /**
   * The writes that create a project and make its creator the owner, without performing them or checking
   * that the nickname is free. See `Writes` in the accounts module for why these exist.
   */
  createWrites(input: {
    readonly projectId: string;
    readonly nickname: string;
    readonly ownerAccountId: string;
  }): Writes<ProjectRecord>;
  /** Creates a project with its creator as owner. `None` means the nickname is taken. */
  create(input: {
    readonly projectId: string;
    readonly nickname: string;
    readonly ownerAccountId: string;
  }): EffectGen<Option.Option<ProjectRecord>, DatabaseError>;
  byId(projectId: string): EffectGen<Option.Option<ProjectRecord>, DatabaseError>;
  byNickname(nickname: string): EffectGen<Option.Option<ProjectRecord>, DatabaseError>;
  /** Every project an account belongs to, with the role it holds, oldest membership first. */
  membershipsOf(accountId: string): EffectGen<ReadonlyArray<{
    readonly project: ProjectRecord;
    readonly role: ProjectRole;
  }>, DatabaseError>;
  /** The role an account holds in a project; `None` when it is not a member. */
  roleOf(input: { readonly projectId: string; readonly accountId: string }): EffectGen<Option.Option<ProjectRole>, DatabaseError>;
  members(projectId: string): EffectGen<ReadonlyArray<MemberRecord>, DatabaseError>;
  /** Adds a member. `None` means the account is already one. */
  addMember(input: {
    readonly projectId: string;
    readonly accountId: string;
    readonly role: ProjectRole;
  }): EffectGen<Option.Option<MemberRecord>, DatabaseError>;
  /**
   * Removes a member. `false` means they were the project's last owner and were kept: a project with no
   * owner can never be administered again.
   */
  removeMember(input: { readonly projectId: string; readonly accountId: string }): EffectGen<boolean, DatabaseError>;
}
