import { describe, expect, test } from "bun:test";
import type { HistoryEntry } from "../session";
import { activeText, agoText, deviceDetail, deviceNameOf, historyTexts, passkeyText } from "./deviceTexts";

const now = new Date(2026, 10, 30, 12, 0).getTime();
const at = new Date(2026, 10, 28, 15, 14).getTime();
const MINUTE = 60_000;

test.each([
  { passed: 0, text: "just now" }, { passed: 59_999, text: "just now" }, { passed: MINUTE, text: "1 minute ago" }, { passed: 59 * MINUTE, text: "59 minutes ago" },
  { passed: 60 * MINUTE, text: "1 hour ago" }, { passed: 47 * 60 * MINUTE, text: "1 day ago" }, { passed: 48 * 60 * MINUTE, text: "2 days ago" }, { passed: -5000, text: "just now" },
])("$passed ms ago: $text", ({ passed, text }) => {
  expect(agoText({ at: now - passed, now })).toBe(text);
});

test.each([
  { name: "in use", activeNow: true, lastActiveAt: now, text: "● Active now" },
  { name: "not in use", activeNow: false, lastActiveAt: now - 2 * 24 * 60 * MINUTE, text: "○ 2 days ago" },
  { name: "not known", activeNow: false, lastActiveAt: undefined, text: undefined },
])("$name: $text", ({ activeNow, lastActiveAt, text }) => {
  expect(activeText({ activeNow, lastActiveAt, now })).toBe(text as string);
});

describe("what a device is called", () => {
  test.each([
    { device: { kind: "computer", name: "agenticloud" }, text: "agenticloud" },
    { device: { kind: "phone" }, text: "A phone" }, { device: { kind: "browser" }, text: "A browser" },
    { device: { kind: "computer" }, text: "A computer" }, { device: { kind: "unknown" }, text: "A device" },
  ] as const)("$text", ({ device, text }) => {
    expect(deviceNameOf(device)).toBe(text);
  });

  test.each([
    { name: "renamed, with a key", device: { name: "Work laptop", osName: "Alex's MacBook Pro", keyName: "charm-cedar-slice" }, text: "Alex's MacBook Pro · key charm-cedar-slice" },
    { name: "under its own name", device: { name: "Pixel 10 Pro", osName: "Pixel 10 Pro" }, text: undefined },
    { name: "under its own name, with a key", device: { name: "agenticloud", osName: "agenticloud", keyName: "bygone-resolute-puma" }, text: "key bygone-resolute-puma" },
    { name: "nothing reported", device: {}, text: undefined },
  ])("$name: $text", ({ device, text }) => {
    expect(deviceDetail(device)).toBe(text as string);
  });
});

describe("a line of a device's history", () => {
  const entry = { at, event: "request", outcome: "approved" } as const;
  test.each<{ readonly name: string; readonly entry: HistoryEntry; readonly what: string; readonly detail: string }>([
    { name: "approved elsewhere", entry: { ...entry, approvedBy: { deviceId: "d", name: "Alex's phone" }, programs: [["jive login"]], location: { city: "Toronto", countryCode: "CA", latitude: 1, longitude: 2 } }, what: "✓ Approved on Alex's phone", detail: "Nov 28, 3:14 PM · jive login · reported near Toronto, CA" },
    { name: "approved, by an unnamed device", entry: { ...entry, approvedBy: { deviceId: "d" } }, what: "✓ Approved on another device", detail: "Nov 28, 3:14 PM" },
    { name: "approved, by no one known", entry, what: "✓ Approved", detail: "Nov 28, 3:14 PM" },
    { name: "refused", entry: { ...entry, outcome: "refused", approvedBy: { deviceId: "d", name: "Alex's phone" }, programs: [["skill-sync", "jive login"]] }, what: "✕ Refused on Alex's phone", detail: "Nov 28, 3:14 PM · skill-sync › jive login" },
    { name: "expired", entry: { ...entry, outcome: "expired" }, what: "– Expired, no answer", detail: "Nov 28, 3:14 PM" },
    { name: "pending", entry: { ...entry, outcome: "pending" }, what: "… Waiting for an answer", detail: "Nov 28, 3:14 PM" },
    { name: "a sign-in", entry: { at, event: "signIn", outcome: "signedIn" }, what: "✓ Signed in", detail: "Nov 28, 3:14 PM" },
    { name: "a phone link", entry: { at, event: "phoneLink", outcome: "signedIn" }, what: "✓ Signed in with a phone link", detail: "Nov 28, 3:14 PM" },
    { name: "a place with no name is never shown", entry: { ...entry, location: { latitude: 1, longitude: 2 }, ipAddress: "203.0.113.7" }, what: "✓ Approved", detail: "Nov 28, 3:14 PM" },
  ])("$name", ({ entry: shown, what, detail }) => {
    expect(historyTexts(shown)).toEqual({ what, detail });
  });
});

test.each([
  { name: "used today, here", lastUsedAt: now, usedByThisDevice: true, text: "Added Nov 28 · last used today, on this device" },
  { name: "used yesterday", lastUsedAt: now - 24 * 60 * MINUTE, usedByThisDevice: false, text: "Added Nov 28 · last used yesterday" },
  { name: "used before that", lastUsedAt: at, usedByThisDevice: false, text: "Added Nov 28 · last used Nov 28" },
  { name: "not used since the server records it", lastUsedAt: undefined, usedByThisDevice: true, text: "Added Nov 28" },
])("a passkey $name", ({ lastUsedAt, usedByThisDevice, text }) => {
  expect(passkeyText({ passkey: { addedAt: at, usedByThisDevice, ...(lastUsedAt === undefined ? {} : { lastUsedAt }) }, now })).toBe(text);
});
