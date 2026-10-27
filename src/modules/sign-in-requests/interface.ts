import { Data } from "effect";
import type { Option } from "effect";
import type { EffectGen } from "effective-modules";
import type { DatabaseError } from "../database/interface";

/**
 * Sign-in requests: how a program on someone's machine (the Jive daemon) gets a session from a person's
 * passkey sign-in without the session's token passing through the browser.
 *
 * 1. The program opens a request and keeps its claim secret.
 * 2. The person opens the login page with the request id, checks that the confirmation code there matches
 *    the one the program shows, and signs in or creates an account; that ceremony approves the request.
 * 3. The program claims the request with its secret and receives a new session, minted at claim time. A
 *    claim succeeds once.
 *
 * The confirmation code is what stops a person approving a request someone else opened and sent them a link
 * to: it only matches what their own program shows if the request is theirs.
 */

/** Ten minutes: time to switch to the browser and find a passkey, short enough that a stray link goes stale. */
export const SIGN_IN_REQUEST_TTL_SECONDS = 10 * 60;

export interface OpenedSignInRequest {
  readonly requestId: string;
  /** Returned once, to the program that opened the request. Only its digest is stored. */
  readonly claimSecret: string;
  readonly confirmationCode: string;
  readonly expiresAt: string;
}

export interface SignInRequestState {
  readonly confirmationCode: string;
  readonly status: "pending" | "approved";
  readonly expiresAt: string;
}

/** Who approved a request: the account and the project the claimed session will be for. */
export interface SignInApproval {
  readonly accountId: string;
  readonly projectId: string;
}

/**
 * The request can't be used: unknown, expired, already approved or already claimed, or the claim secret is
 * wrong. One reason for all of them, so a caller learns nothing about a request it does not hold.
 */
export class SignInRequestUnusable extends Data.TaggedError("SignInRequestUnusable")<{}> {}

export type ClaimOutcome =
  | { readonly status: "pending" }
  | { readonly status: "approved"; readonly approval: SignInApproval };

export interface ISignInRequests {
  open(): EffectGen<OpenedSignInRequest, DatabaseError>;
  /** What the login page shows; `None` when the request is unknown, expired or already claimed. */
  describe(requestId: string): EffectGen<Option.Option<SignInRequestState>, DatabaseError>;
  /** Records the person who just completed a passkey ceremony as the request's approver. Once only. */
  approve(input: { readonly requestId: string } & SignInApproval): EffectGen<void, SignInRequestUnusable | DatabaseError>;
  /**
   * Claims an approved request: the first claim with the right secret gets the approval, and the request is
   * spent. A pending request is reported as pending and stays claimable.
   */
  claim(input: { readonly requestId: string; readonly claimSecret: string }): EffectGen<ClaimOutcome, SignInRequestUnusable | DatabaseError>;
}
