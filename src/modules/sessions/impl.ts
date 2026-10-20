import { Option, pipe } from "effect";
import { Query } from "effect-qb";
import { implementing, type EffectGen } from "effective-modules";
import type { ActorKind, Grant, ProjectRole } from "../../api/contract";
import { appModules } from "../index";
import type { DatabaseError } from "../database/interface";
import { Accounts, ProjectMembers, SessionGrants, Sessions } from "../database/schema";
import type { ISessions, ResolvedSession, SessionRecord } from "./interface";
import type { Writes } from "../accounts/interface";

/** Prefix on every token, so one found in a log or a file is recognisable as a Jive credential. */
const TOKEN_PREFIX = "jive_";

export class SessionsImpl extends implementing(appModules.Sessions)
  .uses(appModules.Database, appModules.Crypto)
  implements ISessions {

  *issue(input: {
    readonly sessionId: string;
    readonly projectId: string;
    readonly actorKind: ActorKind;
    readonly actorId: string;
    readonly issuedByAccountId: string;
    readonly expiresInSeconds: number;
    readonly grants: ReadonlyArray<Grant>;
  }): EffectGen<{ readonly token: string; readonly session: SessionRecord }, DatabaseError> {
    const writes = yield* this.issueWrites(input);
    yield* this.dependencies.Database.batch(writes.plans);
    return { token: writes.token, session: writes.record };
  }

  *issueWrites(input: {
    readonly sessionId: string;
    readonly projectId: string;
    readonly actorKind: ActorKind;
    readonly actorId: string;
    readonly issuedByAccountId: string;
    readonly expiresInSeconds: number;
    readonly grants: ReadonlyArray<Grant>;
  }): EffectGen<Writes<SessionRecord> & { readonly token: string }, never> {
    const { token, tokenHash } = yield* this.dependencies.Crypto.mintToken(TOKEN_PREFIX);
    const createdAt = new Date().toISOString();
    const expiresAt = new Date(Date.now() + input.expiresInSeconds * 1000).toISOString();

    return {
      token,
      // The session and its grants are one unit. A session that exists without the grants it was minted
      // with is not a lesser session — it is one whose authority nobody can account for.
      plans: [
        Query.insert(Sessions, {
          session_id: input.sessionId,
          token_hash: tokenHash,
          project_id: input.projectId,
          actor_kind: input.actorKind,
          actor_id: input.actorId,
          issued_by_account_id: input.issuedByAccountId,
          created_at: createdAt,
          expires_at: expiresAt,
          revoked_at: null,
        }),
        ...input.grants.map((grant) => Query.insert(SessionGrants, {
          session_id: input.sessionId,
          external_system_integration_id: grant.integrationId,
          operation: grant.operation,
        })),
      ],
      record: {
        sessionId: input.sessionId,
        projectId: input.projectId,
        actorKind: input.actorKind,
        actorId: input.actorId,
        issuedByAccountId: input.issuedByAccountId,
        createdAt,
        expiresAt,
        grants: input.grants.map((grant) => ({ integrationId: grant.integrationId, operation: grant.operation })),
      },
    };
  }

  *resolve(token: string): EffectGen<Option.Option<ResolvedSession>, DatabaseError> {
    const tokenHash = yield* this.dependencies.Crypto.digest(token);

    // One query joining the session to the account that issued it and to that account's membership of
    // the session's project. The membership join is what makes removing someone from a project revoke
    // the agent and pipeline sessions they minted inside it, without a sweep.
    const row = yield* this.dependencies.Database.queryOne(pipe(
      Query.select({
        sessionId: Sessions.session_id,
        projectId: Sessions.project_id,
        actorKind: Sessions.actor_kind,
        actorId: Sessions.actor_id,
        expiresAt: Sessions.expires_at,
        accountId: Accounts.account_id,
        username: Accounts.username,
        role: ProjectMembers.role,
      }),
      Query.from(Sessions),
      Query.innerJoin(Accounts, Query.eq(Sessions.issued_by_account_id, Accounts.account_id)),
      Query.innerJoin(ProjectMembers, Query.and(
        Query.eq(ProjectMembers.project_id, Sessions.project_id),
        Query.eq(ProjectMembers.account_id, Sessions.issued_by_account_id),
      )),
      Query.where(Query.and(
        Query.eq(Sessions.token_hash, tokenHash),
        Query.isNull(Sessions.revoked_at),
        // Expiry is compared as text because the column is ISO-8601 UTC, whose lexicographic order is
        // chronological; see the note in `../database/schema`.
        Query.gt(Sessions.expires_at, new Date().toISOString()),
      )),
    ));

    return Option.map(row, (found) => ({
      sessionId: found.sessionId,
      projectId: found.projectId,
      actorKind: found.actorKind as ActorKind,
      actorId: found.actorId,
      accountId: found.accountId,
      username: found.username,
      role: found.role as ProjectRole,
    }));
  }

  *list(projectId: string): EffectGen<ReadonlyArray<SessionRecord>, DatabaseError> {
    const rows = yield* this.dependencies.Database.query(pipe(
      Query.select({
        sessionId: Sessions.session_id,
        projectId: Sessions.project_id,
        actorKind: Sessions.actor_kind,
        actorId: Sessions.actor_id,
        issuedByAccountId: Sessions.issued_by_account_id,
        createdAt: Sessions.created_at,
        expiresAt: Sessions.expires_at,
      }),
      Query.from(Sessions),
      Query.where(Query.and(
        Query.eq(Sessions.project_id, projectId),
        Query.isNull(Sessions.revoked_at),
      )),
      Query.orderBy(Sessions.created_at, "desc"),
    ));

    const grants = yield* this.dependencies.Database.query(pipe(
      Query.select({
        sessionId: SessionGrants.session_id,
        integrationId: SessionGrants.external_system_integration_id,
        operation: SessionGrants.operation,
      }),
      Query.from(SessionGrants),
      Query.innerJoin(Sessions, Query.eq(SessionGrants.session_id, Sessions.session_id)),
      Query.where(Query.eq(Sessions.project_id, projectId)),
    ));

    return rows.map((row) => ({
      sessionId: row.sessionId,
      projectId: row.projectId,
      actorKind: row.actorKind as ActorKind,
      actorId: row.actorId,
      issuedByAccountId: row.issuedByAccountId,
      createdAt: row.createdAt,
      expiresAt: row.expiresAt,
      grants: grants
        .filter((grant) => grant.sessionId === row.sessionId)
        .map((grant) => ({ integrationId: grant.integrationId, operation: grant.operation })),
    }));
  }

  *revoke(input: { readonly projectId: string; readonly sessionId: string }): EffectGen<boolean, DatabaseError> {
    const live = yield* this.list(input.projectId);
    if (!live.some((session) => session.sessionId === input.sessionId)) return false;

    yield* this.dependencies.Database.mutate(pipe(
      Query.update(Sessions, { revoked_at: new Date().toISOString() }),
      Query.where(Query.eq(Sessions.session_id, input.sessionId)),
    ));
    return true;
  }
}
