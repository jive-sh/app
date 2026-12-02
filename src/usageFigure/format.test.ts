import { expect, test } from "bun:test";
import { usageLines, usageLoading } from "./format";

test.each([
  { metric: "functionCalls", unit: "calls", currentMonth: 1_234_567, label: "Function calls", figure: "1,234,567" },
  { metric: "functionCalls", unit: "calls", currentMonth: 0, label: "Function calls", figure: "0" },
  { metric: "databaseIoGb", unit: "GB", currentMonth: 12.5, label: "Database I/O", figure: "12.5 GB" },
  { metric: "dataEgressGb", unit: "GB", currentMonth: 0.00004, label: "Data egress", figure: "<0.001 GB" },
  { metric: "searchQueryGb", unit: "Query-GB", currentMonth: 0, label: "Search queries", figure: "0 Query-GB" },
  { metric: "actionComputeNodeJsGbHours", unit: "GB-hours", currentMonth: 0.4567, label: "Action compute, Node.js", figure: "0.457 GB-hours" },
  { metric: "aiGatewayCostDollars", unit: "dollars", currentMonth: 1234.5, label: "AI Gateway", figure: "$1,234.50" },
  { metric: "aiGatewayCostDollars", unit: "dollars", currentMonth: 0.001, label: "AI Gateway", figure: "<$0.01" },
  { metric: "fileStorageGb", unit: "GB", currentMonth: 2, label: "File storage", figure: "2 GB" },
  { metric: "some_new_metric", unit: "calls", currentMonth: 2, label: "Some new metric", figure: "2" },
])("$metric $currentMonth reads $label, $figure", ({ label, figure, ...metric }) => {
  expect(usageLines([metric])).toEqual([{ label, figure }]);
});

test("no label is a field name of Convex's", () => {
  for (const metric of ["functionCalls", "databaseIoGb", "queryMutationComputeGbHours", "actionComputeConvexGbHours", "actionComputeCpuGbHours", "aiGatewayCostDollars", "databaseStorageGb"]) {
    expect(usageLines([{ metric, unit: "GB", currentMonth: 1 }])[0]!.label).not.toMatch(/[a-z][A-Z]|_/);
  }
});

test("how much of the month is loaded", () => {
  expect(["complete", "pending", "partial", "failed"].map(usageLoading)).toEqual([undefined, "Loading", "Loading", "Incomplete"]);
});
