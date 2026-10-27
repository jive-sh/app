import type { Option } from "effect";
import type { EffectGen } from "effective-modules";
import type { ActorKind, Grant, ProjectRole } from "../../api/contract";
import type { DatabaseError } from "../database/interface";
import type { Writes } from "../accounts/interface";

/**
 * Sessions: the bearer credentials every request is resolved through, and the grants that say what each
 * one may reach.
 *
 * The token is returned once, at mint time, and only its digest is stored. There is deliberately no way
 * to read a token back out.
 */

/**
 * How long a person's own session lasts, however they signed in: long enough for a working day, short enough
 * that a token left in a shell's history or on a machine is not a lasting credential.
 */
export const PERSON_SESSION_TTL_SECONDS = 12 * 60 * 60;

export interface SessionRecord {
  readonly sessionId: string;
  readonly projectId: string;
  readonly actorKind: ActorKind;
  readonly actorId: string;
  readonly issuedByAccountId: string;
  readonly createdAt: string;
  readonly expiresAt: string;
  readonly grants: ReadonlyArray<Grant>;
}

/** Everything a handler needs about its caller, resolved from the presented token in one query. */
export interface ResolvedSession {
  readonly sessionId: string;
  readonly projectId: string;
  readonly actorKind: ActorKind;
  readonly actorId: string;
  readonly accountId: string;
  readonly username: string;
  readonly role: ProjectRole;
}

export interface ISessions {
  /**
   * Mints a token and returns the writes that would record the session and its grants, without performing
   * them. An `EffectGen` rather than a plain function because minting needs randomness.
   */
  issueWrites(input: {
    readonly sessionId: string;
    readonly projectId: string;
    readonly actorKind: ActorKind;
    readonly actorId: string;
    readonly issuedByAccountId: string;
    readonly expiresInSeconds: number;
    readonly grants: ReadonlyArray<Grant>;
  }): EffectGen<Writes<SessionRecord> & { readonly token: string }, never>;

  issue(input: {
    readonly sessionId: string;
    readonly projectId: string;
    readonly actorKind: ActorKind;
    readonly actorId: string;
    readonly issuedByAccountId: string;
    readonly expiresInSeconds: number;
    readonly grants: ReadonlyArray<Grant>;
  }): EffectGen<{ readonly token: string; readonly session: SessionRecord }, DatabaseError>;

  /**
   * Resolves a presented token. `None` covers every reason a token might not be usable — unknown,
   * expired, revoked, or belonging to an account that is no longer a member of its project — because a
   * caller must not be able to tell those apart.
   */
  resolve(token: string): EffectGen<Option.Option<ResolvedSession>, DatabaseError>;

  list(projectId: string): EffectGen<ReadonlyArray<SessionRecord>, DatabaseError>;
  /** Revokes a session. `false` means no live session of that id exists in that project. */
  revoke(input: { readonly projectId: string; readonly sessionId: string }): EffectGen<boolean, DatabaseError>;
}
