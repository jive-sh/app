import { expect, test } from "bun:test";
import { tabShare } from "./tabShare";

test("two flat tabs are equal, and one tab fills its strip", () => {
  expect(tabShare({ label: "Account", tabs: 2, style: "flat" })).toBe(tabShare({ label: "Organizations", tabs: 2, style: "flat" }));
  expect(tabShare({ label: "jive-sh", tabs: 1, style: "boxed" })).toBe(1);
});

test("otherwise a longer name gets more", () => {
  expect(tabShare({ label: "Organizations", tabs: 2, style: "boxed" })).toBeGreaterThan(tabShare({ label: "Account", tabs: 2, style: "boxed" }));
  expect(tabShare({ label: "Linked Devices", tabs: 3, style: "flat" })).toBeGreaterThan(tabShare({ label: "Keychain", tabs: 3, style: "flat" }));
});
