import type { SignInRequestId } from "../signInRequestLink/parse";

/**
 * Approving a program's sign-in request with a passkey ceremony (`auth:signIn` or `auth:register`). With
 * `trustedMachineName`, the server also trusts the request's machine under that name; without it, the machine's trust
 * stays as the account left it. Trust changes only the label the next request shows: every sign-in still needs the
 * passkey.
 */
export interface SignInRequestApproval {
  readonly requestId: SignInRequestId;
  readonly trustedMachineName?: string;
}

export interface DirectSignInRequestApproval extends SignInRequestApproval {
  readonly approvalLinkSecret: string;
}

/** The arguments a ceremony adds to `auth:signIn` or `auth:register`; none when it approves no request. */
export function approvalArgumentsOf(approval: DirectSignInRequestApproval | undefined): { readonly signInRequestId?: string; readonly approvalLinkSecret?: string; readonly trustedMachineName?: string } {
  if (approval === undefined) return {};
  const { requestId, approvalLinkSecret, trustedMachineName } = approval;
  return { signInRequestId: requestId, approvalLinkSecret, ...(trustedMachineName === undefined ? {} : { trustedMachineName }) };
}

/**
 * Whether the approval page offers "Trust this machine", and the name its field starts with: only for a request from
 * a machine (`jive-daemon` names one; the Jive app and jive 0.12 or older don't) that the account doesn't trust yet.
 */
export function trustOfferOf(maybeMachine: { readonly name: string; readonly trusted: boolean } | undefined): { readonly defaultMachineName: string } | undefined {
  return maybeMachine === undefined || maybeMachine.trusted ? undefined : { defaultMachineName: maybeMachine.name };
}
