import { api } from "@jive-sh/server-client";
import { Option } from "effect";
import { getFunctionName } from "./functions";

/** How long a one-time call may wait for its whole answer. */
export interface AnswerLimits {
  /** For a query or a mutation, and for `SIGN_UP`. */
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

/**
 * For a call over the open connection to an organization's server or the billing server. Convex answers an action there
 * however long it runs, which is at most 30 minutes (the same page). The rest of the 35 is for its turn and the network.
 * Adding a package really takes long: the organization's server waits almost 4 minutes for its pipeline, and does so twice
 * when the repository changed meanwhile. So no shorter limit tells an action that is stuck from one that is still going.
 */
export const CONNECTION_ANSWER_LIMITS: AnswerLimits = { runMs: ANSWER_LIMITS.runMs, actionMs: 35 * 60_000 };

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
  "pendingGitHostConnections:listRepositoriesPage",
  getFunctionName(api.sessions.renew),
  getFunctionName(api.signInRequests.approveOptions),
  // The billing server's and an organization's own.
  "billing:manageCard",
  "billing:setupCard",
  "dependencies:installAvailability",
]);

/**
 * Creating an account. The same sign-up can be sent again only while its challenge lasts, 5 minutes, so one that isn't
 * answered is given up as soon as a mutation is.
 */
export const SIGN_UP = getFunctionName(api.auth.register);

/** Sent again with the same `attemptId`, it is posted once. */
const POST_AGAIN = "Try again without changing it: it won’t be posted twice.";

/** What to do where looking first isn't needed, or isn't enough. */
const FIRST_STEPS = new Map([
  [SIGN_UP, "Try again now: it won’t make a second account. After five minutes, sign in with the passkey you just made instead."],
  [getFunctionName(api.auth.signIn), "Sign in again. If a program was waiting for this sign-in, look there first."],
  [getFunctionName(api.feedback.createComment), POST_AGAIN],
  [getFunctionName(api.feedback.createPost), POST_AGAIN],
  [getFunctionName(api.accounts.setPreferences), "If this page doesn’t show your choice, choose it again."],
  ["dependencies:add", "Look for its commit in the organization’s repository before you try again."],
]);

/** What to do about a mutation or an action that wasn't answered in time and may have happened. None when it only asks. */
export const getFirstStep = (name: string): Option.Option<string> =>
  ONLY_ASKS.has(name)
    ? Option.none()
    : Option.some(Option.getOrElse(Option.fromUndefinedOr(FIRST_STEPS.get(name)), () => "Check whether it did before you try again."));
