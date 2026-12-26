import { AccessTokenRefused, AccessTokenUnreachable, ConnectionLost } from "./convex/errors";
import { ConvexError } from "./convex/functions";
import { Array as Arr, Option, pipe } from "effect";

/**
 * A failure as a person reads it: a label of a few words, never a sentence, a raw error or a name from the server's code
 * (Alex, 2026-12-01: "I don't want ai slop prose anywhere"). A page shows what `getProblemLabel` answers and nothing else.
 */

/** Something this app refuses itself; `label` is what is shown. */
export class Problem extends Error {
  constructor(readonly label: string) {
    super(label);
    this.name = "Problem";
  }
}

const NOT_SIGNED_IN = "The session token opens no live session. Sign in again.";

export const isSessionEndedReason = (reason: unknown): boolean =>
  reason === NOT_SIGNED_IN || reason === "Sign in again: this session has expired or was signed out.";

export const isSessionEnded = (cause: unknown): boolean =>
  cause instanceof ConvexError && isSessionEndedReason(cause.data);

/**
 * Whether `@jive-sh/server` refused the account this organization. Its other refusals to sign an access token, such as a
 * signing key that isn't ready, say nothing about the account's access.
 */
export const isOrganizationRefused = (cause: unknown): boolean =>
  isSessionEnded(cause) || (cause instanceof ConvexError && /^This organization is unavailable to this account/.test(String(cause.data)));

/** What `@jive-sh/server` refuses with, and what is shown for it. Its own words reach nobody. */
const REFUSALS: ReadonlyArray<{ readonly says: RegExp; readonly label: string }> = [
  { says: /^This passkey prompt expired/, label: "Expired" },
  { says: /^That passkey is not registered with Jive|^That passkey is not one of this account's/, label: "Unknown passkey" },
  { says: /^That passkey is already registered/, label: "Already registered" },
  { says: /^The passkey .*could not be (verified|read)|^The passkey came from an Android app/, label: "Passkey not verified" },
  { says: /^Use a passkey this account already has|^Adding a passkey takes one/, label: "Needs this account's passkey" },
  { says: /^This is the account's only passkey/, label: "Only passkey" },
  { says: /^Removing a passkey takes another/, label: "Needs another passkey" },
  { says: /^That (device|machine) is not one of this account's/, label: "Unknown device" },
  { says: /^Only a computer that has proved its key/, label: "Computers only" },
  { says: /^Only the Jive app on a phone/, label: "Phones only" },
  { says: /^Only a session admin can do that/, label: "Session admin required" },
  { says: /^Check in this device before changing/, label: "Device not checked in" },
  { says: /^Update Jive to manage sessions/, label: "Update required" },
  { says: /^This phone already gets another account's/, label: "On in another account" },
  { says: /^Requests already go to this phone under another device/, label: "On under another device" },
  { says: /^This sign-in request has expired/, label: "Expired" },
  { says: /^A username is 3 to 32/, label: "3–32 letters, digits, hyphens" },
  { says: /^That username is taken|^The handle .* was taken/, label: "Username taken" },
  { says: /^An account keeps every username/, label: "10 usernames at most" },
  { says: /^Enter a valid Git email address/, label: "Invalid Git email" },
  { says: /^Git username cannot contain/, label: "Invalid Git username" },
  { says: /^Git email cannot contain/, label: "Invalid Git email" },
  { says: /^Git username must be at most/, label: "Git username up to 128 characters" },
  { says: /^Git email must be at most/, label: "Git email up to 254 characters" },
  { says: /^Managed organizations need billing details/, label: "Billing coming soon" },
  { says: /^Add billing details to create a managed organization/, label: "Add a card first" },
  { says: /^Your last payment failed/, label: "Payment failed" },
  { says: /^Billing details aren't available yet/, label: "Billing unavailable" },
  { says: /^An organization name is 3 to 64/, label: "3–64 lowercase letters, digits, hyphens" },
  { says: /^A self-hosted Convex server's address/, label: "Invalid address" },
  { says: /^An organization named .* already exists|already has a project "/, label: "Name taken" },
  { says: /production deployment was not\./, label: "Server not created" },
  { says: /^This account doesn't own this organization|^Only an owner of this organization/, label: "Owners only" },
  { says: /^This organization is unavailable to this account/, label: "Not found" },
  { says: /^No account has the username/, label: "Unknown username" },
  { says: /is already a user of this organization/, label: "Already a user" },
  { says: /is not a user of this organization/, label: "Not a user" },
  { says: /^An organization keeps at least one owner/, label: "Last owner" },
  { says: /^Title must contain text/, label: "Invalid title" },
  { says: /^Post must contain text/, label: "Invalid post" },
  { says: /^Comment must contain text/, label: "Invalid comment" },
  { says: /^You have reached the hourly limit for new posts/, label: "Posting limit" },
  { says: /^You have reached the hourly limit for new comments/, label: "Comment limit" },
  { says: /^That public npm package was not found/, label: "Package not found" },
  { says: /^npm could not verify that package/, label: "Package unavailable" },
];

const FAILED = "Failed";

/** A passkey prompt the person closed: a browser's names for it, and Credential Manager's as react-native-passkeys passes them on. */
const isCancelled = (cause: Error): boolean =>
  cause.name === "NotAllowedError" || cause.name === "AbortError" || /\b(UserCancelled|Interrupted|DomError: (NotAllowed|Abort)Error)\b/.test(cause.message);

/** The passkey being made is on this device already: the options excluded it. */
export const isAlreadyHere = (cause: unknown): boolean =>
  cause instanceof Error && (cause.name === "InvalidStateError" || /\bDomError: InvalidStateError\b/.test(cause.message));

const getRefusalLabel = (reason: string): string => pipe(
  Arr.findFirst(REFUSALS, ({ says }) => says.test(reason)),
  Option.match({ onNone: () => FAILED, onSome: ({ label }) => label }),
);

/** What to show for a failure, and none when the session ended or the person closed the passkey prompt. */
export function getProblemLabel(cause: unknown): Option.Option<string> {
  if (isSessionEnded(cause)) return Option.none();
  if (cause instanceof AccessTokenRefused || cause instanceof AccessTokenUnreachable) return getProblemLabel(cause.cause);
  if (cause instanceof ConnectionLost) return Option.some("Connection lost");
  if (cause instanceof Problem) return Option.some(cause.label);
  if (cause instanceof ConvexError) return Option.some(getRefusalLabel(String(cause.data)));
  if (!(cause instanceof Error)) return Option.some(FAILED);
  if (isCancelled(cause)) return Option.none();
  if (/\bNoCredentials\b/.test(cause.message)) return Option.some("No passkey");
  if (/failed to fetch|network request failed|load failed|unable to resolve host|network is unreachable/i.test(cause.message)) return Option.some("Offline");
  return Option.some(FAILED);
}

/** `getProblemLabel` for the pages that don't take an Option yet. */
export const problemOf = (cause: unknown) => Option.getOrUndefined(getProblemLabel(cause));

/** What to show for a read that failed, which nobody can cancel. */
export const failureOf = (cause: unknown): string => Option.getOrElse(getProblemLabel(cause), () => FAILED);
