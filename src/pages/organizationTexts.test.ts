import { expect, test } from "bun:test";
import { billingLineTexts, connectorKindDetail, costText, dayText, monthEndText } from "./organizationTexts";

test.each([
  { name: "everything known", line: { value: 41_000, included: 25_000_000, projectedValue: 1_271_000, projectedCost: 0 }, texts: { used: "41,000", included: "Included 25,000,000", projected: "Projected 1,271,000 · $0.00" } },
  { name: "nothing reported is unknown, never 0", line: {}, texts: { used: "unknown" } },
  { name: "a cost without a projected value", line: { value: 1, projectedCost: 12.5 }, texts: { used: "1", projected: "Projected $12.50" } },
  { name: "none used", line: { value: 0 }, texts: { used: "0" } },
])("a line of the month, $name", ({ line, texts }) => {
  expect(billingLineTexts({ label: "Function calls", unit: "calls", ...line })).toEqual(texts);
});

test("a line that is money says its projection once", () => {
  expect(billingLineTexts({ label: "AI Gateway", unit: "USD", value: 1.25, projectedValue: 38.75, projectedCost: 38.75 })).toEqual({ used: "$1.25", projected: "Projected $38.75" });
});

test("a cost, a month's end and the day prices were read", () => {
  expect([costText(12.5), costText(undefined), monthEndText(Date.UTC(2027, 0, 1)), dayText("2026-12-01")]).toEqual(["$12.50", "unknown", "Jan 1", "Dec 1, 2026"]);
});

test.each([
  { name: "none installed", connections: [], detail: "(0 installed, 0 connected)" },
  { name: "installed with no connection", connections: [0], detail: "(1 installed, 0 connected)" },
  { name: "a connector with two accounts counts once", connections: [2, 0, 1], detail: "(3 installed, 2 connected)" },
])("a connector kind's detail, $name", ({ connections, detail }) => {
  expect(connectorKindDetail(connections.map((count) => ({ connections: Array.from({ length: count }, (_, index) => ({ connectionId: `connection-${index}`, accountName: null, resources: [] })) })))).toBe(detail);
});
