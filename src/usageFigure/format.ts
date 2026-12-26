import { Option } from "effect";

/** One figure of a deployment's usage, as `organizations:usage` answers it. */
export interface UsageMetric {
  readonly metric: string;
  readonly unit: string;
  readonly currentMonth: number;
}

/** What Convex's metrics are called on its own usage page; its API answers their field names. */
const LABELS: Readonly<Record<string, string>> = {
  functionCalls: "Function calls",
  databaseIoGb: "Database I/O",
  dataEgressGb: "Data egress",
  searchQueryGb: "Search queries",
  queryMutationComputeGbHours: "Query and mutation compute",
  actionComputeConvexGbHours: "Action compute, Convex",
  actionComputeNodeJsGbHours: "Action compute, Node.js",
  actionComputeCpuGbHours: "Action compute, CPU",
  aiGatewayCostDollars: "AI Gateway",
};

/** A field name this app doesn't know, as words without its unit: `fileStorageGb` is File storage. */
const wordsOf = (metric: string): string => {
  const words = metric
    .replace(/(GbHours|Gb|Dollars)$/, "")
    .replace(/[_-]+/g, " ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

export const isCurrencyUnit = (unit: string): boolean => unit === "USD" || unit === "dollars";

/** A figure with its unit: an amount of money, a count, or so many of a unit. A figure too small for three decimals isn't shown as none. */
export function usageFigure({ unit, currentMonth }: Pick<UsageMetric, "unit" | "currentMonth">): string {
  if (isCurrencyUnit(unit))
    return currentMonth > 0 && currentMonth < 0.01
      ? "<$0.01"
      : `$${currentMonth.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  if (unit === "calls") return currentMonth.toLocaleString("en-US", { maximumFractionDigits: 0 });
  return currentMonth > 0 && currentMonth < 0.001 ? `<0.001 ${unit}` : `${currentMonth.toLocaleString("en-US", { maximumFractionDigits: 3 })} ${unit}`;
}

export const usageLines = (metrics: ReadonlyArray<UsageMetric>): ReadonlyArray<{ readonly label: string; readonly figure: string }> =>
  metrics.map((one) => ({ label: Option.getOrElse(Option.fromUndefinedOr(LABELS[one.metric]), () => wordsOf(one.metric)), figure: usageFigure(one) }));

/** Whether Convex has loaded the whole month: none when it has, a word when it hasn't. */
export const getUsageLoading = (seedStatus: string): Option.Option<string> =>
  seedStatus === "complete" ? Option.none() : Option.some(seedStatus === "failed" ? "Incomplete" : "Loading");
