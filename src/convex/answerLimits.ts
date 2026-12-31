import { api } from "@jive-sh/server-client";
import { Option } from "effect";
import { getFunctionName } from "./functions";

/** How long a one-time call may wait for its whole answer. */
export interface AnswerLimits {
  /** For a query or a mutation. */
  readonly runMs: number;
  readonly actionMs: number;
}

/**
 * From what Convex allows itself (https://github.com/get-convex/convex-backend/blob/10f24bf32b8e69f0fd7e1cda30472edcbc736625/crates/common/src/knobs.rs).
 *
 * - A query or a mutation waits at most 5 seconds for its turn, then runs for at most 1 second of its own code and 15 of
 *   the database's. The rest of the 30 is for the network, and for a mutation that runs again after a conflict.
 * - An action may run for longer, but Convex gives up on answering any request over HTTP after 5 minutes
 *   (https://docs.convex.dev/production/state/limits).
 */
export const ANSWER_LIMITS: AnswerLimits = { runMs: 30_000, actionMs: 300_000 };

/** Mutations and actions that leave nothing a person would look for, so one that wasn't answered is only asked again. */
const ONLY_ASKS = new Set([
  getFunctionName(api.auth.addPasskeyOptions),
  getFunctionName(api.auth.registrationOptions),
  getFunctionName(api.auth.signInOptions),
  getFunctionName(api.billing.accessToken),
  getFunctionName(api.keychain.addPasskeyChallenge),
  getFunctionName(api.keychain.authorizeAddPasskey),
  getFunctionName(api.keychain.openPhoneLink),
  getFunctionName(api.keychain.phoneLinkChallenge),
  getFunctionName(api.keychain.removePasskeyChallenge),
  getFunctionName(api.linkedDevices.sessionAdminChallenge),
  getFunctionName(api.organizations.usage),
  getFunctionName(api.pendingGitHostConnections.pollSignIn),
  getFunctionName(api.pendingGitHostConnections.startSignIn),
  "pendingGitHostConnections:listRepositories",
  getFunctionName(api.sessions.renew),
  getFunctionName(api.signInRequests.approveOptions),
]);

/** Where trying again without looking first could do it twice, or be refused because it was done. */
const FIRST_STEPS = new Map([
  [getFunctionName(api.auth.register), "Sign in before you create another account. If this one was created, its passkey opens it."],
  [getFunctionName(api.auth.signIn), "Sign in again. If a program was waiting for this sign-in, look there first."],
]);

/** What to do about a mutation or an action that wasn't answered in time and may have happened. None when it only asks. */
export const getFirstStep = (name: string): Option.Option<string> =>
  ONLY_ASKS.has(name)
    ? Option.none()
    : Option.some(Option.getOrElse(Option.fromUndefinedOr(FIRST_STEPS.get(name)), () => "Check whether it did before you try again."));
