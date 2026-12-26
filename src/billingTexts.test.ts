import { expect, test } from "bun:test";
import { Option } from "effect";
import { cardText, getShownBilling, type MyBilling } from "./billingTexts";

test.each([
  { name: "billing not required", billing: { required: false, managed: { status: "comingSoon" } }, shows: false },
  { name: "an admin, whom Jive pays for", billing: { required: true, managed: { status: "allowed" } }, shows: false },
  { name: "no card yet", billing: { required: true, managed: { status: "needsBilling" } }, shows: true },
  { name: "a failed payment", billing: { required: true, managed: { status: "paymentFailed" }, status: "paymentFailed" }, shows: true },
  { name: "a saved card", billing: { required: true, managed: { status: "allowed" }, status: "cardOnFile" }, shows: true },
] satisfies ReadonlyArray<{ name: string; billing: MyBilling; shows: boolean }>)("New organization shows Billing for $name: $shows", ({ billing, shows }) => {
  expect(getShownBilling(Option.some(billing))).toEqual(shows ? Option.some(billing) : Option.none());
});

test("signed out or loading shows no Billing field", () => {
  expect(getShownBilling(Option.none())).toEqual(Option.none());
});

test("a card reads as its brand and last four digits", () => {
  expect(cardText({ brand: "visa", last4: "4242", expMonth: 8, expYear: 2029 })).toBe("Visa •••• 4242");
  expect(cardText({ brand: "", last4: "0005", expMonth: 1, expYear: 2030 })).toBe("Card •••• 0005");
});
