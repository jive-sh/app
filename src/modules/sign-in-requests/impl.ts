import { Effect, Option, pipe } from "effect";
import { Query } from "effect-qb";
import { implementing, type EffectGen } from "effective-modules";
import { appModules } from "../index";
import type { DatabaseError } from "../database/interface";
import { SignInRequests } from "../database/schema";
import type { ClaimOutcome, ISignInRequests, OpenedSignInRequest, SignInApproval, SignInRequestState } from "./interface";
import { SIGN_IN_REQUEST_TTL_SECONDS, SignInRequestUnusable } from "./interface";

/** Prefix on a claim secret, so one found in a log or a file is recognisable as a Jive credential. */
const CLAIM_SECRET_PREFIX = "jive_claim_";

/** Crockford's base32 without I, L, O and U, so a code read aloud or retyped can't be misread. */
const CODE_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

export class SignInRequestsImpl extends implementing(appModules.SignInRequests)
  .uses(appModules.Database, appModules.Crypto)
  implements ISignInRequests {

  *open(): EffectGen<OpenedSignInRequest, DatabaseError> {
    const crypto = this.dependencies.Crypto;
    const requestId = yield* crypto.uuid();
    const { token: claimSecret, tokenHash: claimSecretHash } = yield* crypto.mintToken(CLAIM_SECRET_PREFIX);
    const now = new Date();
    const expiresAt = new Date(now.getTime() + SIGN_IN_REQUEST_TTL_SECONDS * 1000).toISOString();
    // Anyone may open a request, so expired ones are removed here rather than left to accumulate. They grant
    // nothing, so deleting them loses no audit trail.
    yield* this.dependencies.Database.batch([
      pipe(Query.delete(SignInRequests), Query.where(Query.lt(SignInRequests.expires_at, now.toISOString()))),
      Query.insert(SignInRequests, {
        request_id: requestId,
        claim_secret_hash: claimSecretHash,
        approved_account_id: null,
        approved_project_id: null,
        approved_at: null,
        claimed_at: null,
        claim_nonce: null,
        created_at: now.toISOString(),
        expires_at: expiresAt,
      }),
    ]);
    return { requestId, claimSecret, confirmationCode: yield* this.confirmationCodeOf(requestId), expiresAt };
  }

  *describe(requestId: string): EffectGen<Option.Option<SignInRequestState>, DatabaseError> {
    const maybeRow = yield* this.live(requestId);
    if (Option.isNone(maybeRow)) return Option.none();
    return Option.some({
      confirmationCode: yield* this.confirmationCodeOf(requestId),
      status: maybeRow.value.approvedAccountId === null ? "pending" : "approved",
      expiresAt: maybeRow.value.expiresAt,
    });
  }

  *approve(input: { readonly requestId: string } & SignInApproval): EffectGen<void, SignInRequestUnusable | DatabaseError> {
    const now = new Date().toISOString();
    yield* this.dependencies.Database.mutate(pipe(
      Query.update(SignInRequests, { approved_account_id: input.accountId, approved_project_id: input.projectId, approved_at: now }),
      Query.where(Query.and(
        Query.eq(SignInRequests.request_id, input.requestId),
        Query.isNull(SignInRequests.approved_account_id),
        Query.isNull(SignInRequests.claimed_at),
        Query.gt(SignInRequests.expires_at, now),
      )),
    ));
    // The update is conditional, so whether it applied is read back rather than assumed: of two approvals
    // racing, the one whose account is stored is the one that happened.
    const maybeRow = yield* this.live(input.requestId);
    if (Option.isNone(maybeRow) || maybeRow.value.approvedAccountId !== input.accountId || maybeRow.value.approvedAt !== now) {
      return yield* Effect.fail(new SignInRequestUnusable());
    }
  }

  *claim(input: { readonly requestId: string; readonly claimSecret: string }): EffectGen<ClaimOutcome, SignInRequestUnusable | DatabaseError> {
    const crypto = this.dependencies.Crypto;
    const maybeRow = yield* this.live(input.requestId);
    if (Option.isNone(maybeRow) || !crypto.digestsMatch(yield* crypto.digest(input.claimSecret), maybeRow.value.claimSecretHash)) {
      return yield* Effect.fail(new SignInRequestUnusable());
    }
    const row = maybeRow.value;
    if (row.approvedAccountId === null || row.approvedProjectId === null) return { status: "pending" };

    const nonce = yield* crypto.uuid();
    const now = new Date().toISOString();
    yield* this.dependencies.Database.mutate(pipe(
      Query.update(SignInRequests, { claimed_at: now, claim_nonce: nonce }),
      Query.where(Query.and(
        Query.eq(SignInRequests.request_id, input.requestId),
        Query.isNull(SignInRequests.claimed_at),
        Query.gt(SignInRequests.expires_at, now),
      )),
    ));
    const maybeClaimed = yield* this.dependencies.Database.queryOne(pipe(
      Query.select({ claimNonce: SignInRequests.claim_nonce }),
      Query.from(SignInRequests),
      Query.where(Query.eq(SignInRequests.request_id, input.requestId)),
    ));
    if (Option.isNone(maybeClaimed) || maybeClaimed.value.claimNonce !== nonce) {
      return yield* Effect.fail(new SignInRequestUnusable());
    }
    return { status: "approved", approval: { accountId: row.approvedAccountId, projectId: row.approvedProjectId } };
  }

  /** The request, if it exists, has not expired, and has not been claimed. */
  private *live(requestId: string) {
    return yield* this.dependencies.Database.queryOne(pipe(
      Query.select({
        claimSecretHash: SignInRequests.claim_secret_hash,
        approvedAccountId: SignInRequests.approved_account_id,
        approvedProjectId: SignInRequests.approved_project_id,
        approvedAt: SignInRequests.approved_at,
        expiresAt: SignInRequests.expires_at,
      }),
      Query.from(SignInRequests),
      Query.where(Query.and(
        Query.eq(SignInRequests.request_id, requestId),
        Query.isNull(SignInRequests.claimed_at),
        Query.gt(SignInRequests.expires_at, new Date().toISOString()),
      )),
    ));
  }

  /**
   * Eight characters derived from the request id's digest, shown as `XXXX-XXXX` by the program and by the
   * login page. Derived rather than stored, so the two can never disagree.
   */
  private *confirmationCodeOf(requestId: string): EffectGen<string, never> {
    const digest = yield* this.dependencies.Crypto.digest(`sign-in-request:${requestId}`);
    const characters = [...digest.slice(0, 8)].map((_, index) =>
      CODE_ALPHABET[Number.parseInt(digest.slice(index * 2, index * 2 + 2), 16) % CODE_ALPHABET.length]);
    return `${characters.slice(0, 4).join("")}-${characters.slice(4).join("")}`;
  }
}
