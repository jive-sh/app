import { Array as Arr, Data, Match, Option, pipe } from "effect";
import {
  CallUnanswered,
  isConvexCallError,
  isConvexServerErrorMessage,
  isFunctionNotFoundMessage,
  isNetworkErrorMessage,
  unwrapConvexErrorData,
  type ConvexCallError,
} from "./convex/errors";

/**
 * Every user-facing failure in the app flows through here: typed Effect errors from `src/convex/errors.ts` and
 * app-originated `Problem` refusals are translated into plain human prose stating (1) what failed, (2) why it failed,
 * and (3) the concrete recovery action, with zero raw code names, stack traces, internal error IDs, or API fields.
 */

/** Why a call or action failed and what the person can do next. */
export interface ErrorDetail {
  readonly why: string;
  readonly recoveryAction: string;
}

/** A complete user-facing error: what failed, why it failed, and the concrete recovery action. */
export interface UserError extends ErrorDetail {
  readonly whatFailed: string;
}

/** Something this app refuses itself, carrying the plain-language reason and recovery action. */
export class Problem extends Data.TaggedError("Problem")<ErrorDetail> {
  override get message(): string {
    return `${this.why} ${this.recoveryAction}`;
  }
}

/** A standard `Problem` when an organization has no Convex server configured for `subject`. */
export const serverUnavailableProblem = (subject: string): Problem =>
  new Problem({
    why: `This organization doesn’t have a server set up for ${subject} yet.`,
    recoveryAction: "Ask an organization owner to connect a server, or try again later.",
  });

const NOT_SIGNED_IN = "The session token opens no live session. Sign in again.";

export const isSessionEndedReason = (reason: unknown): boolean =>
  reason === NOT_SIGNED_IN || reason === "Sign in again: this session has expired or was signed out.";

export const isSessionEnded = (cause: unknown): boolean => Option.exists(unwrapConvexErrorData(cause), isSessionEndedReason);

/** Whether the session ended or the account lost access to this organization. */
export const isOrganizationRefused = (cause: unknown): boolean =>
  isSessionEnded(cause) || Option.exists(unwrapConvexErrorData(cause), (data) => /^This organization is unavailable to this account/.test(String(data)));

const SIGN_UP_ALREADY_SENT = /^This sign-up was already sent/;

/** What `@jive-sh/server` refuses with, translated into plain-language cause and recovery action. Its own words reach nobody. */
const REFUSALS: ReadonlyArray<{ readonly says: RegExp; readonly detail: ErrorDetail }> = [
  {
    says: SIGN_UP_ALREADY_SENT,
    detail: {
      why: "Your account may already exist.",
      recoveryAction: "Choose Sign in and use the passkey you just made. If that doesn’t work, create an account again.",
    },
  },
  {
    says: /^This passkey prompt expired/,
    detail: { why: "The passkey prompt expired.", recoveryAction: "Start the action again to get a fresh prompt." },
  },
  {
    says: /^That passkey is not registered with Jive|^That passkey is not one of this account's/,
    detail: { why: "That passkey isn’t registered to this account.", recoveryAction: "Choose a passkey for this account, or create a new account." },
  },
  {
    says: /^That passkey is already registered/,
    detail: { why: "That passkey is already registered.", recoveryAction: "Sign in with it instead, or create a new passkey." },
  },
  {
    says: /^The passkey .*could not be (verified|read)|^The passkey came from an Android app/,
    detail: { why: "Your device’s passkey response couldn’t be verified.", recoveryAction: "Try again, or use a different passkey." },
  },
  {
    says: /^Use a passkey this account already has|^Adding a passkey takes one/,
    detail: {
      why: "You need to confirm with a passkey already on this account.",
      recoveryAction: "Try again and pick one of this account’s existing passkeys.",
    },
  },
  {
    says: /^This is the account's only passkey/,
    detail: { why: "This is your account’s only passkey, so it can’t be removed.", recoveryAction: "Add another passkey first, then remove this one." },
  },
  {
    says: /^Removing a passkey takes another/,
    detail: {
      why: "You can’t confirm removal with the same passkey you’re removing.",
      recoveryAction: "Try again and confirm with a different passkey on this account.",
    },
  },
  {
    says: /^That (device|machine) is not one of this account's/,
    detail: { why: "That device isn’t linked to this account anymore.", recoveryAction: "Refresh the list to see your current devices." },
  },
  {
    says: /^Only a computer that has proved its key/,
    detail: { why: "Only a signed-in computer can do that.", recoveryAction: "Sign in on a computer and try again." },
  },
  {
    says: /^Only the Jive app on a phone/,
    detail: { why: "Only the Jive app on a phone can approve sign-in requests.", recoveryAction: "Open Jive on your phone to turn on sign-in approvals." },
  },
  {
    says: /^Only a session admin can do that/,
    detail: {
      why: "This device isn’t set up as a session admin.",
      recoveryAction: "Turn on sign-in approvals on this device, or use another session admin device.",
    },
  },
  {
    says: /^Check in this device before changing/,
    detail: { why: "This device hasn’t finished checking in with Jive yet.", recoveryAction: "Wait a moment and try again." },
  },
  {
    says: /^Update Jive to manage sessions/,
    detail: { why: "This version of Jive is too old to manage sessions.", recoveryAction: "Update the Jive app and try again." },
  },
  {
    says: /^This phone already gets another account's/,
    detail: {
      why: "This phone already receives sign-in requests for another account.",
      recoveryAction: "Turn off sign-in approvals on that account first, then try again.",
    },
  },
  {
    says: /^Requests already go to this phone under another device/,
    detail: {
      why: "This phone is already receiving sign-in requests under another device entry.",
      recoveryAction: "Turn off sign-in approvals on the older device entry, then try again.",
    },
  },
  {
    says: /^This sign-in request has expired/,
    detail: { why: "This sign-in request expired.", recoveryAction: "Start a new sign-in from the other device and try again." },
  },
  {
    says: /^A username is 3 to 32/,
    detail: { why: "Usernames must be 3 to 32 characters using letters, digits, or hyphens.", recoveryAction: "Edit the username and try again." },
  },
  {
    says: /^That username is taken|^The handle .* was taken/,
    detail: { why: "That username is already taken.", recoveryAction: "Choose a different username and try again." },
  },
  {
    says: /^An account keeps every username/,
    detail: { why: "This account has reached the limit of 10 usernames.", recoveryAction: "Keep your current username, or use one you already own." },
  },
  {
    says: /^Enter a valid Git email address/,
    detail: { why: "That doesn’t look like a valid Git email address.", recoveryAction: "Enter a valid email address and try again." },
  },
  {
    says: /^Git username cannot contain/,
    detail: { why: "The Git username contains unsupported characters.", recoveryAction: "Remove control characters or angle brackets and try again." },
  },
  {
    says: /^Git email cannot contain/,
    detail: { why: "The Git email contains unsupported characters.", recoveryAction: "Enter a plain email address and try again." },
  },
  {
    says: /^Git username must be at most/,
    detail: { why: "The Git username must be 128 characters or fewer.", recoveryAction: "Shorten the username and try again." },
  },
  {
    says: /^Git email must be at most/,
    detail: { why: "The Git email must be 254 characters or fewer.", recoveryAction: "Enter a shorter email address and try again." },
  },
  {
    says: /^Managed organizations need billing details/,
    detail: {
      why: "Managed organizations require billing details, which aren’t available yet.",
      recoveryAction: "Use a self-hosted server for now, or try again later.",
    },
  },
  {
    says: /^Add billing details to create a managed organization/,
    detail: {
      why: "Creating a managed organization requires a payment method on file.",
      recoveryAction: "Add billing details in your account settings, then try again.",
    },
  },
  {
    says: /^Your last payment failed/,
    detail: { why: "Your last payment failed.", recoveryAction: "Update your payment method in billing details, then try again." },
  },
  {
    says: /^Billing details aren't available yet/,
    detail: { why: "Billing details aren’t available right now.", recoveryAction: "Try again in a moment." },
  },
  {
    says: /^An organization name is 3 to 64/,
    detail: { why: "Organization names must be 3 to 64 lowercase letters, digits, or hyphens.", recoveryAction: "Edit the name and try again." },
  },
  {
    says: /^A self-hosted Convex server's address/,
    detail: { why: "That server address isn’t valid.", recoveryAction: "Enter a valid HTTPS server address and try again." },
  },
  {
    says: /^An organization named .* already exists|already has a project "/,
    detail: { why: "An organization with that name already exists.", recoveryAction: "Choose a different name and try again." },
  },
  {
    says: /production deployment was not\./,
    detail: { why: "The organization’s server deployment couldn’t be created.", recoveryAction: "Try creating the organization again in a moment." },
  },
  {
    says: /^This account doesn't own this organization|^Only an owner of this organization/,
    detail: { why: "Only organization owners can do that.", recoveryAction: "Ask an organization owner to make this change." },
  },
  {
    says: /^This organization is unavailable to this account/,
    detail: { why: "This organization isn’t available to your account.", recoveryAction: "Return to your organizations list or ask an owner for access." },
  },
  {
    says: /^No account has the username/,
    detail: { why: "No Jive account matches that username.", recoveryAction: "Check the spelling and try again." },
  },
  {
    says: /is already a user of this organization/,
    detail: { why: "That person is already a member of this organization.", recoveryAction: "Update their role or teams in the members list instead." },
  },
  {
    says: /is not a user of this organization/,
    detail: { why: "That person is no longer a member of this organization.", recoveryAction: "Refresh the members list to see current members." },
  },
  {
    says: /^An organization keeps at least one owner/,
    detail: { why: "Every organization must keep at least one owner.", recoveryAction: "Make another member an owner before making this change." },
  },
  {
    says: /^Title must contain text/,
    detail: { why: "A title can’t be empty.", recoveryAction: "Enter a title and try again." },
  },
  {
    says: /^Post must contain text/,
    detail: { why: "The post body can’t be empty.", recoveryAction: "Write your post and try again." },
  },
  {
    says: /^Comment must contain text/,
    detail: { why: "A comment can’t be empty.", recoveryAction: "Write a comment and try again." },
  },
  {
    says: /^You have reached the hourly limit for new posts/,
    detail: { why: "You’ve reached the hourly limit for new posts.", recoveryAction: "Wait a little while and try posting again." },
  },
  {
    says: /^You have reached the hourly limit for new comments/,
    detail: { why: "You’ve reached the hourly limit for new comments.", recoveryAction: "Wait a little while and try commenting again." },
  },
  {
    says: /^That public npm package was not found/,
    detail: { why: "That public package couldn’t be found on npm.", recoveryAction: "Check the package name and try again." },
  },
  {
    says: /^npm could not verify that package/,
    detail: { why: "npm couldn’t verify that package right now.", recoveryAction: "Check the package name or try again in a moment." },
  },
  {
    says: /already has a conflicting package\.json/,
    detail: {
      why: "That repository already contains a package.json for another project.",
      recoveryAction: "Choose an empty repository or one configured for this organization.",
    },
  },
  {
    says: /does not have push access to/,
    detail: {
      why: "Your connected GitHub account doesn’t have push access to that repository.",
      recoveryAction: "Choose a repository you can push to, or connect a different GitHub account.",
    },
  },
  {
    says: /is archived and cannot be initialized/,
    detail: { why: "That repository is archived.", recoveryAction: "Unarchive it or choose a different repository." },
  },
  {
    says: /^This pending git-host connection has expired/,
    detail: { why: "Your GitHub sign-in expired before the organization was created.", recoveryAction: "Connect GitHub again and try once more." },
  },
  {
    says: /^This pending git-host connection is unavailable|already attached to another organization/,
    detail: { why: "That GitHub sign-in can’t be used for this organization.", recoveryAction: "Connect GitHub again to continue." },
  },
  {
    says: /already bound to another organization|already belongs to another organization|already registered to another organization/,
    detail: { why: "That repository is already linked to another organization.", recoveryAction: "Choose a different repository and try again." },
  },
  {
    says: /^Only a self-hosted organization can be removed/,
    detail: { why: "Only self-hosted organizations can be removed here.", recoveryAction: "Leave the organization instead." },
  },
  {
    says: /^Remove the organization's repositories and connections first/,
    detail: {
      why: "This organization still has active repositories or connections.",
      recoveryAction: "Remove its repositories and connections first, then try removing it again.",
    },
  },
];

const UNEXPECTED_DETAIL: ErrorDetail = {
  why: "An unexpected error stopped this request.",
  recoveryAction: "Try again in a moment.",
};

const serverLabel = (server: string): string => {
  if (server === "jive") return "Jive’s server";
  if (server === "billing") return "The billing server";
  return "This organization’s server";
};

const lowerServerLabel = (server: string): string => {
  if (server === "jive") return "Jive’s server";
  if (server === "billing") return "the billing server";
  return "this organization’s server";
};

/** A passkey prompt the person closed: a browser's names for it, and Credential Manager's as react-native-passkeys passes them on. */
const isCancelled = (cause: Error): boolean =>
  cause.name === "NotAllowedError" || cause.name === "AbortError" || /\b(UserCancelled|Interrupted|DomError: (NotAllowed|Abort)Error)\b/.test(cause.message);

/** The passkey being made is on this device already: the options excluded it. */
export const isAlreadyHere = (cause: unknown): boolean =>
  cause instanceof Error && (cause.name === "InvalidStateError" || /\bDomError: InvalidStateError\b/.test(cause.message));

const explainRefusal = (data: unknown, maybeServer: Option.Option<string>): ErrorDetail => {
  if (typeof data === "string") {
    const maybeMatched = Arr.findFirst(REFUSALS, ({ says }) => says.test(data));
    if (Option.isSome(maybeMatched)) return maybeMatched.value.detail;
  }
  const actor = Option.match(maybeServer, { onNone: () => "The server", onSome: serverLabel });
  return { why: `${actor} couldn’t complete that request.`, recoveryAction: "Try again in a moment." };
};

const explainConvexCallError = (error: ConvexCallError): Option.Option<ErrorDetail> =>
  pipe(
    Match.value(error),
    Match.tag("NoSession", () =>
      Option.some<ErrorDetail>({
        why: "You’re not signed in on this device.",
        recoveryAction: "Sign in to continue.",
      }),
    ),
    Match.tag("AccessTokenRefused", ({ cause }) =>
      isSessionEnded(cause)
        ? Option.none<ErrorDetail>()
        : Option.some(
            Option.getOrElse(explainCause(cause), () => ({
              why: "This account doesn’t have access to that server.",
              recoveryAction: "Return to your organizations list or ask an owner for access.",
            })),
          ),
    ),
    Match.tag("AccessTokenUnreachable", ({ cause }) =>
      isSessionEnded(cause)
        ? Option.none<ErrorDetail>()
        : Option.some(
            Option.getOrElse(explainCause(cause), () => ({
              why: "Couldn’t reach Jive’s server to verify access.",
              recoveryAction: "Check your internet connection and try again.",
            })),
          ),
    ),
    Match.tag("ConnectionLost", () =>
      Option.some<ErrorDetail>({
        why: "The connection dropped before the server responded.",
        recoveryAction: "Check your internet connection and try again.",
      }),
    ),
    Match.tag("CallUnanswered", ({ server, maybeFirstStep }) =>
      Option.some<ErrorDetail>(
        Option.match(maybeFirstStep, {
          onNone: () => ({ why: `${serverLabel(server)} didn’t answer in time.`, recoveryAction: "Check your internet connection and try again." }),
          onSome: (firstStep) => ({ why: "It may still have gone through.", recoveryAction: firstStep }),
        }),
      ),
    ),
    Match.tag("ConvexRefusal", ({ server, data }) =>
      isSessionEndedReason(data) ? Option.none<ErrorDetail>() : Option.some(explainRefusal(data, Option.some(server))),
    ),
    Match.tag("ConvexNetworkError", ({ server }) =>
      Option.some<ErrorDetail>({
        why: `Couldn’t reach ${lowerServerLabel(server)}.`,
        recoveryAction: "Check your internet connection and try again.",
      }),
    ),
    Match.tag("ConvexServerFault", ({ server, kind }) => {
      if (kind === "serverError") {
        return Option.some<ErrorDetail>({
          why: `${serverLabel(server)} ran into an error.`,
          recoveryAction: "Try again in a moment.",
        });
      }
      if (kind === "functionNotFound") {
        return Option.some<ErrorDetail>({
          why: `${serverLabel(server)} doesn’t support this feature yet.`,
          recoveryAction: "Update the app or server and try again.",
        });
      }
      return Option.some<ErrorDetail>({
        why: `${serverLabel(server)} couldn’t complete that request.`,
        recoveryAction: "Try again in a moment.",
      });
    }),
    Match.exhaustive,
  );

/** Translates any error into plain-language `{ why, recoveryAction }`, or `None` for ended sessions and cancelled passkey prompts. */
export function explainCause(cause: unknown): Option.Option<ErrorDetail> {
  if (isSessionEnded(cause)) return Option.none();
  if (isConvexCallError(cause)) return explainConvexCallError(cause);
  if (cause instanceof Problem) return Option.some({ why: cause.why, recoveryAction: cause.recoveryAction });
  const maybeRefusalData = unwrapConvexErrorData(cause);
  if (Option.isSome(maybeRefusalData)) return Option.some(explainRefusal(maybeRefusalData.value, Option.none()));
  if (!(cause instanceof Error)) return Option.some(UNEXPECTED_DETAIL);
  if (isCancelled(cause)) return Option.none();
  if (/\bNoCredentials\b/.test(cause.message)) {
    return Option.some({
      why: "No Jive passkey was found on this device.",
      recoveryAction: "Create an account, or use a device that already has your passkey.",
    });
  }
  if (isNetworkErrorMessage(cause.message)) {
    return Option.some({
      why: "Couldn’t reach the server.",
      recoveryAction: "Check your internet connection and try again.",
    });
  }
  if (isFunctionNotFoundMessage(cause.message)) {
    return Option.some({
      why: "The server doesn’t support this feature yet.",
      recoveryAction: "Update the app or server and try again.",
    });
  }
  if (isConvexServerErrorMessage(cause.message)) {
    return Option.some({
      why: "The server ran into an error.",
      recoveryAction: "Try again in a moment.",
    });
  }
  return Option.some(UNEXPECTED_DETAIL);
}

const sentence = (text: string): string => {
  const trimmed = text.trim();
  return trimmed === "" || /[.!?…]$/.test(trimmed) ? trimmed : `${trimmed}.`;
};

/** Formats a structured `UserError` into concise, plain-language sentences. */
export const formatUserError = ({ whatFailed, why, recoveryAction }: UserError): string =>
  [sentence(whatFailed), sentence(why), sentence(recoveryAction)].filter((part) => part !== "").join(" ");

/** Formats an explicit static error with what failed, why, and the concrete recovery action. */
export const userError = (whatFailed: string, why: string, recoveryAction: string): string => formatUserError({ whatFailed, why, recoveryAction });

/** What failed, in the caller's words, which say that it wasn't done. A call that may have been done doesn't say so. */
const getWhatFailed = (cause: unknown, whatFailed: string): string => {
  if (cause instanceof CallUnanswered && Option.isSome(cause.maybeFirstStep)) return `${serverLabel(cause.server)} didn’t confirm this in time.`;
  if (Option.exists(unwrapConvexErrorData(cause), (data) => SIGN_UP_ALREADY_SENT.test(String(data)))) return "This sign-up was already sent.";
  return sentence(whatFailed);
};

/** Structured error for an interactive action, or `None` when the session ended or the person cancelled a passkey prompt. */
export const describeProblem = (cause: unknown, whatFailed: string): Option.Option<UserError> =>
  Option.map(explainCause(cause), (detail) => ({ whatFailed: getWhatFailed(cause, whatFailed), ...detail }));

/** Structured error for a read or non-cancellable action (always returns a complete `UserError`). */
export const describeFailure = (cause: unknown, whatFailed: string): UserError =>
  Option.getOrElse(describeProblem(cause, whatFailed), () => ({ whatFailed: sentence(whatFailed), ...UNEXPECTED_DETAIL }));

/** Formatted string for an interactive action, or `None` when the session ended or the person cancelled a passkey prompt. */
export const formatProblem = (cause: unknown, whatFailed: string): Option.Option<string> => Option.map(describeProblem(cause, whatFailed), formatUserError);

/** Formatted string for a read or non-cancellable action (always returns plain prose with what failed, why, and recovery). */
export const formatFailure = (cause: unknown, whatFailed: string): string => formatUserError(describeFailure(cause, whatFailed));
