import { describe, expect, test } from "bun:test";
import { Option } from "effect";
import {
  AccessTokenRefused,
  AccessTokenUnreachable,
  classifyConvexError,
  ConnectionLost,
  ConvexNetworkError,
  ConvexRefusal,
  ConvexServerFault,
  isTransientConvexFailure,
  NoSession,
} from "./convex/errors";
import { ConvexError } from "./convex/functions";
import {
  describeFailure,
  describeProblem,
  formatFailure,
  formatProblem,
  isAlreadyHere,
  isOrganizationRefused,
  isSessionEnded,
  Problem,
  serverUnavailableProblem,
  userError,
  type UserError,
} from "./problem";

const named = (name: string, message = "The operation either timed out or was not allowed.") => Object.assign(new Error(message), { name });

const BARE_GENERIC = /^(failed|error|something went wrong|offline|unavailable|expired|not allowed|open failed|copy failed|not copied)\.?$/i;
const RAW_CODE_LEAK = /\[CONVEX|Request ID:|accounts:me|linkedDevices:list|ConvexError|TypeError|ECONNREFUSED|ENETUNREACH|stack trace|at\s+\w+\s+\(/i;

function assertMinimumLovableError(error: UserError) {
  expect(error.whatFailed.trim().length).toBeGreaterThan(8);
  expect(error.why.trim().length).toBeGreaterThan(10);
  expect(error.recoveryAction.trim().length).toBeGreaterThan(10);
  for (const part of [error.whatFailed, error.why, error.recoveryAction]) {
    expect(part.trim()).not.toMatch(BARE_GENERIC);
    expect(part).not.toMatch(RAW_CODE_LEAK);
  }
}

describe("a closed passkey prompt shows nothing", () => {
  test.each([
    { name: "a browser", cause: named("NotAllowedError") },
    { name: "a browser giving way to another prompt", cause: named("AbortError") },
    { name: "Android, creating", cause: new Error("UserCancelled") },
    { name: "Android, as Expo wraps it", cause: new Error("Call to function 'ReactNativePasskeys.get' has been rejected.\n→ Caused by: UserCancelled") },
    { name: "Android, taken over", cause: new Error("Interrupted") },
    { name: "Android, as the DOMException a browser would throw", cause: new Error("DomError: NotAllowedError - The user closed it") },
  ])("$name", ({ cause }) => {
    expect(describeProblem(cause, "Couldn’t sign in.")).toEqual(Option.none());
    expect(formatProblem(cause, "Couldn’t sign in.")).toEqual(Option.none());
  });
});

/** Every sentence `@jive-sh/server` refuses pages with, verified against minimum-lovable-product standards. */
const refusals = [
  { says: "Add billing details to create a managed organization.", expectsWhy: /payment method/i },
  { says: "Your last payment failed. Update your billing details to create a managed organization.", expectsWhy: /last payment failed/i },
  { says: "Billing details aren't available yet.", expectsWhy: /billing details/i },
  { says: "This passkey prompt expired. Try again.", expectsWhy: /passkey prompt expired/i },
  {
    says: "This sign-up was already sent. Sign in with the passkey you just made. If that opens no account, create one again.",
    expectsWhy: /account may already exist/i,
  },
  { says: "That passkey is not registered with Jive.", expectsWhy: /isn’t registered/i },
  { says: "That passkey is not one of this account's passkeys.", expectsWhy: /isn’t registered/i },
  { says: "That passkey is already registered.", expectsWhy: /already registered/i },
  { says: "That passkey is already registered. Sign in instead.", expectsWhy: /already registered/i },
  { says: "The passkey sign-in could not be verified: Unexpected origin", expectsWhy: /couldn’t be verified/i },
  { says: "The passkey could not be verified", expectsWhy: /couldn’t be verified/i },
  {
    says: "The passkey came from an Android app, and https://jive.sh/.well-known/assetlinks.json could not be read to check it.",
    expectsWhy: /couldn’t be verified/i,
  },
  { says: "Use a passkey this account already has.", expectsWhy: /passkey already on this account/i },
  {
    says: "Adding a passkey takes one this account already has. On a computer that has one, show a new code with Add a phone, and scan it.",
    expectsWhy: /passkey already on this account/i,
  },
  { says: "This is the account's only passkey. Add another before removing it.", expectsWhy: /only passkey/i },
  { says: "Removing a passkey takes another of this account's passkeys.", expectsWhy: /same passkey/i },
  { says: "That device is not one of this account's devices.", expectsWhy: /isn’t linked/i },
  { says: "That machine is not one of this account's machines.", expectsWhy: /isn’t linked/i },
  { says: "Only a computer that has proved its key can be trusted.", expectsWhy: /signed-in computer/i },
  { says: "Only the Jive app on a phone can receive sign-in requests.", expectsWhy: /app on a phone/i },
  { says: "Only a session admin can do that.", expectsWhy: /session admin/i },
  { says: "Check in this device before changing session admin.", expectsWhy: /checking in/i },
  { says: "Update Jive to manage sessions.", expectsWhy: /too old/i },
  { says: "This phone already gets another account's sign-in requests. Turn phone approval off in that account first.", expectsWhy: /another account/i },
  { says: "Requests already go to this phone under another device. Turn its remote approval off, or sign out there, first.", expectsWhy: /another device/i },
  { says: "This sign-in request has expired or was already used. Start again from the program that opened it.", expectsWhy: /sign-in request expired/i },
  { says: "A username is 3 to 32 letters, digits and hyphens, and starts and ends with a letter or digit.", expectsWhy: /3 to 32/i },
  { says: "That username is taken.", expectsWhy: /already taken/i },
  { says: "The handle amber-river-stone was taken meanwhile. Try again.", expectsWhy: /already taken/i },
  { says: "An account keeps every username it had, and holds ten at most. Choose one it had before.", expectsWhy: /limit of 10 usernames/i },
  { says: "Managed organizations need billing details, which are coming soon. Create a self-hosted organization meanwhile.", expectsWhy: /billing details/i },
  { says: "An organization name is 3 to 64 lowercase letters, digits and inner hyphens.", expectsWhy: /3 to 64/i },
  { says: "A self-hosted Convex server's address is an http or https URL.", expectsWhy: /server address isn’t valid/i },
  { says: "An organization named jive-sh already exists.", expectsWhy: /already exists/i },
  { says: 'Jive\'s Convex team already has a project "jive-sh"; choose another name.', expectsWhy: /already exists/i },
  {
    says: 'The project "jive-sh" was created in Jive\'s Convex team, but its production deployment was not. A person must remove the project before the name can be used.',
    expectsWhy: /deployment couldn’t be created/i,
  },
  { says: "This account doesn't own this organization.", expectsWhy: /organization owners/i },
  { says: "Only an owner of this organization may change its users.", expectsWhy: /organization owners/i },
  { says: "This organization is unavailable to this account.", expectsWhy: /isn’t available to your account/i },
  { says: "No account has the username rose.", expectsWhy: /matches that username/i },
  { says: "rose is already a user of this organization.", expectsWhy: /already a member/i },
  { says: "rose is not a user of this organization.", expectsWhy: /no longer a member/i },
  { says: "An organization keeps at least one owner.", expectsWhy: /at least one owner/i },
  { says: "Enter a valid Git email address.", expectsWhy: /valid Git email/i },
  { says: "Git username cannot contain angle brackets, control characters or line breaks.", expectsWhy: /unsupported characters/i },
  { says: "Git email cannot contain angle brackets, control characters or line breaks.", expectsWhy: /unsupported characters/i },
  { says: "Git username must be at most 128 characters.", expectsWhy: /128 characters/i },
  { says: "Git email must be at most 254 characters.", expectsWhy: /254 characters/i },
  { says: "Title must contain text.", expectsWhy: /title can’t be empty/i },
  { says: "Post must contain text.", expectsWhy: /post body can’t be empty/i },
  { says: "Comment must contain text.", expectsWhy: /comment can’t be empty/i },
  { says: "You have reached the hourly limit for new posts.", expectsWhy: /hourly limit for new posts/i },
  { says: "You have reached the hourly limit for new comments.", expectsWhy: /hourly limit for new comments/i },
  { says: "That public npm package was not found.", expectsWhy: /couldn’t be found on npm/i },
  { says: "npm could not verify that package.", expectsWhy: /couldn’t verify that package/i },
  { says: "A sentence this app has never seen.", expectsWhy: /couldn’t complete that request/i },
];

test.each(refusals)("server refusal translates cleanly for both raw ConvexError and typed ConvexRefusal: $says", ({ says, expectsWhy }) => {
  for (const cause of [new ConvexError(says), new ConvexRefusal({ server: "jive", data: says, cause: new ConvexError(says) })]) {
    const described = Option.getOrThrow(describeProblem(cause, "Couldn’t complete that action."));
    assertMinimumLovableError(described);
    expect(described.why).toMatch(expectsWhy);
    expect(described.why).not.toContain("amber-river-stone");
    expect(described.why).not.toContain("rose");
    expect(described.why).not.toContain("assetlinks.json");
  }
});

test.each(["The session token opens no live session. Sign in again.", "Sign in again: this session has expired or was signed out."])(
  "an ended session is detected for both raw ConvexError and typed ConvexRefusal, and shows no error label",
  (reason) => {
    const raw = new ConvexError(reason);
    const typed = new ConvexRefusal({ server: "jive", data: reason, cause: raw });
    expect(isSessionEnded(raw)).toBe(true);
    expect(isSessionEnded(typed)).toBe(true);
    expect(isSessionEnded(new Error(reason))).toBe(false);
    expect(describeProblem(raw, "Couldn’t load your account.")).toEqual(Option.none());
    expect(describeProblem(typed, "Couldn’t load your account.")).toEqual(Option.none());
  },
);

describe("typed Effect errors from src/convex/errors.ts", () => {
  test.each([
    {
      name: "NoSession",
      cause: new NoSession(),
      expectsWhy: /not signed in/i,
      expectsRecovery: /sign in/i,
    },
    {
      name: "ConnectionLost",
      cause: new ConnectionLost(),
      expectsWhy: /connection dropped/i,
      expectsRecovery: /try again/i,
    },
    {
      name: "ConvexNetworkError on Jive server",
      cause: new ConvexNetworkError({ server: "jive", cause: new TypeError("Failed to fetch") }),
      expectsWhy: /Jive’s server/i,
      expectsRecovery: /internet connection/i,
    },
    {
      name: "ConvexNetworkError on organization server",
      cause: new ConvexNetworkError({ server: "organization:acme", cause: new TypeError("Network request failed") }),
      expectsWhy: /organization’s server/i,
      expectsRecovery: /internet connection/i,
    },
    {
      name: "ConvexNetworkError on billing server",
      cause: new ConvexNetworkError({ server: "billing", cause: new TypeError("Failed to fetch") }),
      expectsWhy: /billing server/i,
      expectsRecovery: /internet connection/i,
    },
    {
      name: "ConvexServerFault serverError on Jive server",
      cause: new ConvexServerFault({
        server: "jive",
        kind: "serverError",
        cause: new Error("[CONVEX Q(accounts:me)] [Request ID: 0a1b] Server Error"),
      }),
      expectsWhy: /Jive’s server ran into an error/i,
      expectsRecovery: /try again/i,
    },
    {
      name: "ConvexServerFault serverError on organization server",
      cause: new ConvexServerFault({
        server: "organization:acme",
        kind: "serverError",
        cause: new Error("[CONVEX Q(workflowView:list)] [Request ID: f123] Server Error"),
      }),
      expectsWhy: /organization’s server ran into an error/i,
      expectsRecovery: /try again/i,
    },
    {
      name: "ConvexServerFault functionNotFound",
      cause: new ConvexServerFault({
        server: "organization:acme",
        kind: "functionNotFound",
        cause: new Error("Could not find public function for 'teams:listMemberships'"),
      }),
      expectsWhy: /doesn’t support this feature yet/i,
      expectsRecovery: /update/i,
    },
    {
      name: "ConvexServerFault unexpected",
      cause: new ConvexServerFault({ server: "jive", kind: "unexpected", cause: new Error("boom") }),
      expectsWhy: /couldn’t complete/i,
      expectsRecovery: /try again/i,
    },
    {
      name: "AccessTokenRefused with billing unavailable",
      cause: new AccessTokenRefused({ cause: new ConvexRefusal({ server: "jive", data: "Billing details aren't available yet.", cause: "x" }) }),
      expectsWhy: /billing details/i,
      expectsRecovery: /try again/i,
    },
    {
      name: "AccessTokenUnreachable with network error",
      cause: new AccessTokenUnreachable({ cause: new ConvexNetworkError({ server: "jive", cause: new TypeError("Failed to fetch") }) }),
      expectsWhy: /Jive’s server/i,
      expectsRecovery: /internet connection/i,
    },
  ])("$name produces a complete, leak-free UserError", ({ cause, expectsWhy, expectsRecovery }) => {
    const described = Option.getOrThrow(describeProblem(cause, "Couldn’t load your account."));
    assertMinimumLovableError(described);
    expect(described.why).toMatch(expectsWhy);
    expect(described.recoveryAction).toMatch(expectsRecovery);
  });

  test("classifyConvexError categorizes raw Convex failures accurately and marks transient outages", () => {
    const serverFault = classifyConvexError("jive", new Error("[CONVEX Q(accounts:me)] [Request ID: 0a1b] Server Error"));
    expect(serverFault._tag).toBe("ConvexServerFault");
    if (serverFault._tag === "ConvexServerFault") expect(serverFault.kind).toBe("serverError");
    expect(isTransientConvexFailure(serverFault)).toBe(true);

    const customQueryFault = classifyConvexError("organization:acme", new Error("[CONVEX Q(workflowView:activityRuntime)] The readings broke"));
    expect(customQueryFault._tag).toBe("ConvexServerFault");
    if (customQueryFault._tag === "ConvexServerFault") expect(customQueryFault.kind).toBe("unexpected");
    expect(isTransientConvexFailure(customQueryFault)).toBe(false);

    const network = classifyConvexError("jive", new TypeError("Failed to fetch"));
    expect(network._tag).toBe("ConvexNetworkError");
    expect(isTransientConvexFailure(network)).toBe(true);

    const refusal = classifyConvexError("jive", new ConvexError("The session token opens no live session. Sign in again."));
    expect(refusal._tag).toBe("ConvexRefusal");
    expect(isTransientConvexFailure(refusal)).toBe(false);
    expect(isSessionEnded(refusal)).toBe(true);

    const orgRefusal = classifyConvexError("jive", new ConvexError("This organization is unavailable to this account."));
    expect(isOrganizationRefused(orgRefusal)).toBe(true);
    expect(isTransientConvexFailure(orgRefusal)).toBe(false);
  });
});

test.each([
  {
    name: "a refusal of the app's own",
    cause: new Problem({ why: "Notifications are turned off for Jive.", recoveryAction: "Enable notifications in your device settings and try again." }),
    expectsWhy: /Notifications are turned off/i,
  },
  { name: "serverUnavailableProblem", cause: serverUnavailableProblem("workflows"), expectsWhy: /doesn’t have a server set up/i },
  { name: "no connection, in a browser", cause: new TypeError("Failed to fetch"), expectsWhy: /Couldn’t reach the server/i },
  { name: "no connection, in the app", cause: new TypeError("Network request failed"), expectsWhy: /Couldn’t reach the server/i },
  { name: "no passkey on the phone", cause: new Error("NoCredentials"), expectsWhy: /No Jive passkey was found/i },
  {
    name: "a raw Convex server error",
    cause: new Error("[CONVEX Q(linkedDevices:list)] [Request ID: 0a1b] Server Error"),
    expectsWhy: /server ran into an error/i,
  },
  { name: "something that is no error", cause: "organizations:list", expectsWhy: /unexpected error/i },
])("$name never collapses to bare Failed", ({ cause, expectsWhy }) => {
  const described = Option.getOrThrow(describeProblem(cause, "Couldn’t load your devices."));
  assertMinimumLovableError(described);
  expect(described.why).toMatch(expectsWhy);
});

test("a passkey already on this device, as a browser and as Android say it", () => {
  expect(
    [named("InvalidStateError"), new Error("DomError: InvalidStateError - One of the excluded credentials exists"), new Error("UserCancelled")].map(
      isAlreadyHere,
    ),
  ).toEqual([true, true, false]);
});

test("a read that failed always explains what failed, why, and how to recover", () => {
  const described = describeFailure(named("AbortError"), "Couldn’t load your account.");
  assertMinimumLovableError(described);
  const formatted = formatFailure(named("AbortError"), "Couldn’t load your account.");
  expect(formatted).not.toMatch(BARE_GENERIC);
  expect(formatted).toContain("Couldn’t load your account.");
});

test("userError formats clean sentences without double punctuation", () => {
  expect(userError("Couldn’t copy the code", "Clipboard access was blocked", "Type the code manually")).toBe(
    "Couldn’t copy the code. Clipboard access was blocked. Type the code manually.",
  );
});
