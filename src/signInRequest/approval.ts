import { Option } from "effect";
import type { SignInRequestId } from "../signInRequestLink/parse";

/**
 * Approving a program's sign-in request with a passkey ceremony (`auth:signIn` or `auth:register`). With
 * `maybeTrustedMachineName`, the server also trusts the request's machine under that name; without it, the machine's trust
 * stays as the account left it. Trust changes only the label the next request shows: every sign-in still needs the
 * passkey.
 */
export interface SignInRequestApproval {
  readonly requestId: SignInRequestId;
  readonly maybeTrustedMachineName: Option.Option<string>;
}

export interface DirectSignInRequestApproval extends SignInRequestApproval {
  readonly approvalLinkSecret: string;
}

/** The argument that trusts the machine, which only an approval with a name for it adds. */
export const trustArgumentsOf = ({ maybeTrustedMachineName }: SignInRequestApproval) =>
  Option.match(maybeTrustedMachineName, { onNone: () => ({}), onSome: (trustedMachineName) => ({ trustedMachineName }) });

/** The arguments a ceremony that approves a request adds to `auth:signIn` or `auth:register`. */
export const approvalArgumentsOf = (approval: DirectSignInRequestApproval) => ({
  signInRequestId: approval.requestId,
  approvalLinkSecret: approval.approvalLinkSecret,
  ...trustArgumentsOf(approval),
});

export interface TrustOffer {
  readonly defaultMachineName: string;
}

/**
 * Whether the approval page offers "Trust this machine", and the name its field starts with: only for a request from
 * a machine (`jive-daemon` names one; the Jive app and jive 0.12 or older don't) that the account doesn't trust yet.
 */
export const getTrustOffer = (maybeMachine: Option.Option<{ readonly name: string; readonly trusted: boolean }>): Option.Option<TrustOffer> =>
  Option.map(
    Option.filter(maybeMachine, ({ trusted }) => !trusted),
    ({ name }) => ({ defaultMachineName: name }),
  );
