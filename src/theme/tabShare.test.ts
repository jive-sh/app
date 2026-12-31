import { expect, test } from "bun:test";
import { ORGANIZATION_TABS } from "../place/parse";
import { compactFontSize, tabShare } from "./tabShare";

const ACCOUNT_TABS = ["Sessions", "Approvals", "Keychain", "Preferences", "Profile"];

test.each([
  { name: "Account's tabs", labels: ACCOUNT_TABS },
  { name: "Account's tabs with a count", labels: ["Sessions", "Approvals 1", "Keychain", "Preferences", "Profile"] },
  { name: "an organization's tabs", labels: [...ORGANIZATION_TABS] },
])("$name are drawn whole on a 360-wide phone, in the widest face and the narrower style", ({ labels }) => {
  const size = compactFontSize(labels);
  const strip = 360 - 2 * 4 - labels.length * 2 * 2;
  const total = labels.reduce((sum, label) => sum + tabShare({ label, tabs: labels.length, style: "boxed" }), 0);
  for (const label of labels) {
    const room = (strip * tabShare({ label, tabs: labels.length, style: "boxed" })) / total;
    // A monospace letter is 0.602 of its size wide.
    expect({ label, fits: label.length * size * 0.602 <= room }).toEqual({ label, fits: true });
  }
});

test("two flat tabs are equal, and one tab fills its strip", () => {
  expect(tabShare({ label: "Account", tabs: 2, style: "flat" })).toBe(tabShare({ label: "Organizations", tabs: 2, style: "flat" }));
  expect(tabShare({ label: "jive-sh", tabs: 1, style: "boxed" })).toBe(1);
});

test("otherwise a longer name gets more", () => {
  expect(tabShare({ label: "Organizations", tabs: 2, style: "boxed" })).toBeGreaterThan(tabShare({ label: "Account", tabs: 2, style: "boxed" }));
  expect(tabShare({ label: "Preferences", tabs: 3, style: "flat" })).toBeGreaterThan(tabShare({ label: "Keychain", tabs: 3, style: "flat" }));
});
