import { describe, expect, test } from "bun:test";
import { Option } from "effect";
import type { Device, HistoryEntry } from "../session";
import { agoText, deviceNameOf, getActiveText, getDeviceDetail, historyTexts, passkeyText } from "./deviceTexts";

const now = new Date(2026, 10, 30, 12, 0).getTime();
const at = new Date(2026, 10, 28, 15, 14).getTime();
const MINUTE = 60_000;

test.each([
  { passed: 0, text: "just now" },
  { passed: 59_999, text: "just now" },
  { passed: MINUTE, text: "1 minute ago" },
  { passed: 59 * MINUTE, text: "59 minutes ago" },
  { passed: 60 * MINUTE, text: "1 hour ago" },
  { passed: 47 * 60 * MINUTE, text: "1 day ago" },
  { passed: 48 * 60 * MINUTE, text: "2 days ago" },
  { passed: -5000, text: "just now" },
])("$passed ms ago: $text", ({ passed, text }) => {
  expect(agoText({ at: now - passed, now })).toBe(text);
});

test.each([
  { name: "in use", device: { activeNow: true, lastActiveAt: now }, maybeText: Option.some("● Online now") },
  { name: "not in use", device: { activeNow: false, lastActiveAt: now - 2 * 24 * 60 * MINUTE }, maybeText: Option.some("○ Last seen 2 days ago") },
  { name: "not known", device: { activeNow: false }, maybeText: Option.none() },
])("a device $name", ({ device, maybeText }) => {
  expect(getActiveText({ device, now })).toEqual(maybeText);
});

describe("what a device is called", () => {
  test.each([
    { device: { name: "agenticloud" }, text: "agenticloud" },
    { device: {}, text: "unknown" },
  ] as const)("$text", ({ device, text }) => {
    expect(deviceNameOf(device)).toBe(text);
  });

  test.each<{ readonly name: string; readonly device: Pick<Device, "name" | "osName" | "keyName" | "kind">; readonly maybeText: Option.Option<string> }>([
    {
      name: "renamed, with a key",
      device: { kind: "computer", name: "Work laptop", osName: "Example laptop", keyName: "plain-copper-lantern" },
      maybeText: Option.some("Example laptop · key plain-copper-lantern"),
    },
    { name: "under its own name", device: { kind: "phone", name: "Pixel 10 Pro", osName: "Pixel 10 Pro" }, maybeText: Option.some("phone") },
    {
      name: "under its own name, with a key",
      device: { kind: "computer", name: "agenticloud", osName: "agenticloud", keyName: "plain-copper-lantern" },
      maybeText: Option.some("computer · key plain-copper-lantern"),
    },
    { name: "nothing reported", device: { kind: "unknown" }, maybeText: Option.none() },
  ])("$name", ({ device, maybeText }) => {
    expect(getDeviceDetail(device)).toEqual(maybeText);
  });
});

describe("a line of a device's history", () => {
  const entry = { at, event: "request", outcome: "approved" } as const;
  test.each<{ readonly name: string; readonly entry: HistoryEntry; readonly what: string; readonly detail: string }>([
    {
      name: "approved elsewhere",
      entry: {
        ...entry,
        approvedBy: { deviceId: "d", name: "My phone" },
        programs: [["jive login"]],
        location: { city: "Toronto", countryCode: "CA", latitude: 1, longitude: 2 },
      },
      what: "✓ Approved on My phone",
      detail: "Nov 28, 3:14 PM · jive login · Toronto, CA",
    },
    { name: "approved, by an unnamed device", entry: { ...entry, approvedBy: { deviceId: "d" } }, what: "✓ Approved on unknown", detail: "Nov 28, 3:14 PM" },
    { name: "approved, by no one known", entry, what: "✓ Approved", detail: "Nov 28, 3:14 PM" },
    {
      name: "refused",
      entry: { ...entry, outcome: "refused", approvedBy: { deviceId: "d", name: "My phone" }, programs: [["skill-sync", "jive login"]] },
      what: "✕ Refused on My phone",
      detail: "Nov 28, 3:14 PM · skill-sync › jive login",
    },
    { name: "expired", entry: { ...entry, outcome: "expired" }, what: "– Expired", detail: "Nov 28, 3:14 PM" },
    { name: "pending", entry: { ...entry, outcome: "pending" }, what: "… Waiting", detail: "Nov 28, 3:14 PM" },
    { name: "a sign-in", entry: { at, event: "signIn", outcome: "signedIn" }, what: "✓ Signed in", detail: "Nov 28, 3:14 PM" },
    { name: "a phone link", entry: { at, event: "phoneLink", outcome: "signedIn" }, what: "✓ Signed in · phone link", detail: "Nov 28, 3:14 PM" },
    {
      name: "a place with no name is never shown",
      entry: { ...entry, location: { latitude: 1, longitude: 2 }, ipAddress: "203.0.113.7" },
      what: "✓ Approved",
      detail: "Nov 28, 3:14 PM",
    },
    {
      name: "a blank part of a place is left out",
      entry: { ...entry, location: { city: " ", region: "Ontario", countryCode: "", latitude: 1, longitude: 2 } },
      what: "✓ Approved",
      detail: "Nov 28, 3:14 PM · Ontario",
    },
  ])("$name", ({ entry: shown, what, detail }) => {
    expect(historyTexts(shown)).toEqual({ what, detail });
  });
});

test.each([
  { name: "used today, here", passkey: { addedAt: at, lastUsedAt: now, usedByThisDevice: true }, text: "Added Nov 28 · Used today · This device" },
  { name: "used yesterday", passkey: { addedAt: at, lastUsedAt: now - 24 * 60 * MINUTE, usedByThisDevice: false }, text: "Added Nov 28 · Used yesterday" },
  { name: "used before that", passkey: { addedAt: at, lastUsedAt: at, usedByThisDevice: false }, text: "Added Nov 28 · Used Nov 28" },
  { name: "not used since the server records it", passkey: { addedAt: at, usedByThisDevice: true }, text: "Added Nov 28" },
])("a passkey $name", ({ passkey, text }) => {
  expect(passkeyText({ passkey, now })).toBe(text);
});
