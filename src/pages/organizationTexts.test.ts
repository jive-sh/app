import { expect, test } from "bun:test";
import { Option } from "effect";
import { billingLineTexts, costText, dayText, monthEndText } from "./organizationTexts";

test.each([
  {
    name: "everything known",
    line: { value: 41_000, included: 25_000_000, projectedValue: 1_271_000, projectedCost: 0 },
    texts: { used: "41,000", maybeIncluded: Option.some("Included 25,000,000"), maybeProjected: Option.some("Projected 1,271,000 · $0.00") },
  },
  { name: "nothing reported is unknown, never 0", line: {}, texts: { used: "unknown", maybeIncluded: Option.none(), maybeProjected: Option.none() } },
  {
    name: "a cost without a projected value",
    line: { value: 1, projectedCost: 12.5 },
    texts: { used: "1", maybeIncluded: Option.none(), maybeProjected: Option.some("Projected $12.50") },
  },
  { name: "none used", line: { value: 0 }, texts: { used: "0", maybeIncluded: Option.none(), maybeProjected: Option.none() } },
])("a line of the month, $name", ({ line, texts }) => {
  expect(billingLineTexts({ label: "Function calls", unit: "calls", ...line })).toEqual(texts);
});

test("a line that is money says its projection once", () => {
  expect(billingLineTexts({ label: "AI Gateway", unit: "USD", value: 1.25, projectedValue: 38.75, projectedCost: 38.75 })).toEqual({
    used: "$1.25",
    maybeIncluded: Option.none(),
    maybeProjected: Option.some("Projected $38.75"),
  });
});

test("a cost, a month's end and the day prices were read", () => {
  expect([costText(Option.some(12.5)), costText(Option.none()), monthEndText(Date.UTC(2027, 0, 1)), dayText("2026-12-01")]).toEqual([
    "$12.50",
    "unknown",
    "Jan 1",
    "Dec 1, 2026",
  ]);
});
