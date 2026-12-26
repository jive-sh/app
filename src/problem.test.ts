import { describe, expect, test } from "bun:test";
import { ConvexError } from "./convex/functions";
import { Option } from "effect";
import { failureOf, getProblemLabel, isAlreadyHere, isSessionEnded, Problem } from "./problem";

const named = (name: string, message = "The operation either timed out or was not allowed.") => Object.assign(new Error(message), { name });

describe("a closed passkey prompt shows nothing", () => {
  test.each([
    { name: "a browser", cause: named("NotAllowedError") },
    { name: "a browser giving way to another prompt", cause: named("AbortError") },
    { name: "Android, creating", cause: new Error("UserCancelled") },
    { name: "Android, as Expo wraps it", cause: new Error("Call to function 'ReactNativePasskeys.get' has been rejected.\n→ Caused by: UserCancelled") },
    { name: "Android, taken over", cause: new Error("Interrupted") },
    { name: "Android, as the DOMException a browser would throw", cause: new Error("DomError: NotAllowedError - The user closed it") },
  ])("$name", ({ cause }) => {
    expect(getProblemLabel(cause)).toEqual(Option.none());
  });
});

/** Every sentence server 0.31.1 refuses these pages with, read from its source, and the ones agreed for the Users calls. */
const refusals = [
  { says: "Add billing details to create a managed organization.", label: "Add a card first" },
  { says: "Your last payment failed. Update your billing details to create a managed organization.", label: "Payment failed" },
  { says: "Billing details aren't available yet.", label: "Billing unavailable" },
  { says: "This passkey prompt expired. Try again.", label: "Expired" },
  { says: "That passkey is not registered with Jive.", label: "Unknown passkey" },
  { says: "That passkey is not one of this account's passkeys.", label: "Unknown passkey" },
  { says: "That passkey is already registered.", label: "Already registered" },
  { says: "That passkey is already registered. Sign in instead.", label: "Already registered" },
  { says: "The passkey sign-in could not be verified: Unexpected origin", label: "Passkey not verified" },
  { says: "The passkey could not be verified", label: "Passkey not verified" },
  {
    says: "The passkey came from an Android app, and https://jive.sh/.well-known/assetlinks.json could not be read to check it.",
    label: "Passkey not verified",
  },
  { says: "Use a passkey this account already has.", label: "Needs this account's passkey" },
  {
    says: "Adding a passkey takes one this account already has. On a computer that has one, show a new code with Add a phone, and scan it.",
    label: "Needs this account's passkey",
  },
  { says: "This is the account's only passkey. Add another before removing it.", label: "Only passkey" },
  { says: "Removing a passkey takes another of this account's passkeys.", label: "Needs another passkey" },
  { says: "That device is not one of this account's devices.", label: "Unknown device" },
  { says: "That machine is not one of this account's machines.", label: "Unknown device" },
  { says: "Only a computer that has proved its key can be trusted.", label: "Computers only" },
  { says: "Only the Jive app on a phone can receive sign-in requests.", label: "Phones only" },
  { says: "This phone already gets another account's sign-in requests. Turn phone approval off in that account first.", label: "On in another account" },
  { says: "Requests already go to this phone under another device. Turn its remote approval off, or sign out there, first.", label: "On under another device" },
  { says: "This sign-in request has expired or was already used. Start again from the program that opened it.", label: "Expired" },
  { says: "A username is 3 to 32 letters, digits and hyphens, and starts and ends with a letter or digit.", label: "3–32 letters, digits, hyphens" },
  { says: "That username is taken.", label: "Username taken" },
  { says: "The handle amber-river-stone was taken meanwhile. Try again.", label: "Username taken" },
  { says: "An account keeps every username it had, and holds ten at most. Choose one it had before.", label: "10 usernames at most" },
  { says: "Managed organizations need billing details, which are coming soon. Create a self-hosted organization meanwhile.", label: "Billing coming soon" },
  { says: "An organization name is 3 to 64 lowercase letters, digits and inner hyphens.", label: "3–64 lowercase letters, digits, hyphens" },
  { says: "A self-hosted Convex server's address is an http or https URL.", label: "Invalid address" },
  { says: "An organization named jive-sh already exists.", label: "Name taken" },
  { says: 'Jive\'s Convex team already has a project "jive-sh"; choose another name.', label: "Name taken" },
  {
    says: 'The project "jive-sh" was created in Jive\'s Convex team, but its production deployment was not. A person must remove the project before the name can be used.',
    label: "Server not created",
  },
  { says: "This account doesn't own this organization.", label: "Owners only" },
  { says: "Only an owner of this organization may change its users.", label: "Owners only" },
  { says: "This organization is unavailable to this account.", label: "Not found" },
  { says: "No account has the username rose.", label: "Unknown username" },
  { says: "rose is already a user of this organization.", label: "Already a user" },
  { says: "rose is not a user of this organization.", label: "Not a user" },
  { says: "An organization keeps at least one owner.", label: "Last owner" },
  { says: "Enter a valid Git email address.", label: "Invalid Git email" },
  { says: "Git username cannot contain angle brackets, control characters or line breaks.", label: "Invalid Git username" },
  { says: "Git email cannot contain angle brackets, control characters or line breaks.", label: "Invalid Git email" },
  { says: "Git username must be at most 128 characters.", label: "Git username up to 128 characters" },
  { says: "Git email must be at most 254 characters.", label: "Git email up to 254 characters" },
  { says: "A sentence this app has never seen.", label: "Failed" },
];

test.each(refusals)("the server's refusal reads $label", ({ says, label }) => {
  expect(getProblemLabel(new ConvexError(says))).toEqual(Option.some(label));
});

test.each(["The session token opens no live session. Sign in again.", "Sign in again: this session has expired or was signed out."])(
  "an ended session has no error label",
  (reason) => {
    const refusal = new ConvexError(reason);
    expect(isSessionEnded(refusal)).toBe(true);
    expect(isSessionEnded(new Error(reason))).toBe(false);
    expect(getProblemLabel(refusal)).toEqual(Option.none());
  },
);

test.each([
  { name: "a refusal of the app's own", cause: new Problem("Notifications off"), label: "Notifications off" },
  { name: "no connection, in a browser", cause: new TypeError("Failed to fetch"), label: "Offline" },
  { name: "no connection, in the app", cause: new TypeError("Network request failed"), label: "Offline" },
  { name: "no passkey on the phone", cause: new Error("NoCredentials"), label: "No passkey" },
  { name: "a server error, whatever it says", cause: new Error("[CONVEX Q(linkedDevices:list)] [Request ID: 0a1b] Server Error"), label: "Failed" },
  { name: "something that is no error", cause: "organizations:list", label: "Failed" },
])("$name reads $label", ({ cause, label }) => {
  expect(getProblemLabel(cause)).toEqual(Option.some(label));
});

test("a passkey already on this device, as a browser and as Android say it", () => {
  expect(
    [named("InvalidStateError"), new Error("DomError: InvalidStateError - One of the excluded credentials exists"), new Error("UserCancelled")].map(
      isAlreadyHere,
    ),
  ).toEqual([true, true, false]);
});

test("no label is a sentence", () => {
  for (const { label } of refusals) expect(label).not.toMatch(/[.:]|\b(you|your|please|try again|could not|couldn't)\b/i);
});

test("a read that failed always says something", () => {
  expect(failureOf(named("AbortError"))).toBe("Failed");
});
