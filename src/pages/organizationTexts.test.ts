import { expect, test } from "bun:test";
import { billingLineTexts, costText, dayText, monthEndText, packageDetail, repositoryText, workflowText } from "./organizationTexts";

const now = new Date(2026, 10, 30, 12, 0).getTime();
const codeRepository = { owner: "jive-sh", name: "server" };

test("a repository is its owner and name", () => {
  expect(repositoryText(codeRepository)).toBe("jive-sh/server");
});

test("a package shows its repository and when it was last made ready, with the year when that isn't this one, and never as published", () => {
  expect(packageDetail({ codeRepository, lastProvisionedAt: new Date(2026, 10, 28, 15, 14).getTime(), now })).toBe("jive-sh/server · Ready Nov 28, 3:14 PM");
  expect(packageDetail({ codeRepository, lastProvisionedAt: new Date(2025, 10, 28, 15, 14).getTime(), now })).toBe("jive-sh/server · Ready Nov 28, 2025");
});

test.each([
  { name: "no ends", ends: [], text: "1,200 running · 34 waiting" },
  { name: "named ends", ends: [{ name: "Done", count: 1234 }, { name: "Rejected", count: 0 }], text: "1,200 running · 34 waiting · 1,234 Done · 0 Rejected" },
])("a workflow with $name: $text", ({ ends, text }) => {
  expect(workflowText({ name: "w", running: 1200, waiting: 34, ends: [...ends] })).toBe(text);
});

test.each([
  { name: "everything known", line: { value: 41_000, included: 25_000_000, projectedValue: 1_271_000, projectedCost: 0 }, texts: { used: "41,000", included: "Included 25,000,000", projected: "Projected 1,271,000 · $0.00" } },
  { name: "nothing reported is unknown, never 0", line: {}, texts: { used: "unknown" } },
  { name: "a cost without a projected value", line: { value: 1, projectedCost: 12.5 }, texts: { used: "1", projected: "Projected $12.50" } },
  { name: "none used", line: { value: 0 }, texts: { used: "0" } },
])("a line of the month, $name", ({ line, texts }) => {
  expect(billingLineTexts({ label: "Function calls", unit: "calls", ...line })).toEqual(texts);
});

test("a line that is money says its projection once", () => {
  expect(billingLineTexts({ label: "AI Gateway", unit: "dollars", value: 1.25, projectedValue: 38.75, projectedCost: 38.75 })).toEqual({ used: "$1.25", projected: "Projected $38.75" });
});

test("a cost, a month's end and the day prices were read", () => {
  expect([costText(12.5), costText(undefined), monthEndText(Date.UTC(2027, 0, 1)), dayText("2026-12-01")]).toEqual(["$12.50", "unknown", "Jan 1", "Dec 1, 2026"]);
});
