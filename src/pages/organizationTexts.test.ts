import { describe, expect, test } from "bun:test";
import { Option } from "effect";
import { ConnectionLost, ConvexNetworkError, ConvexRefusal, ConvexServerFault } from "../convex/errors";
import { ConvexError } from "../convex/functions";
import {
  billingLineTexts,
  billingLoadError,
  costText,
  dayText,
  isMissingBillingSummaryFunction,
  limitFigure,
  limitsSyncText,
  monthEndText,
  tierLimitTexts,
  tierUsageMetricTexts,
} from "./organizationTexts";

test.each([
  {
    name: "everything known",
    line: { value: 41_000, included: 25_000_000, projectedValue: 1_271_000, projectedCost: 0 },
    texts: {
      used: "41,000",
      maybeIncluded: Option.some("Included 25,000,000"),
      maybeProjected: Option.some("Projected 1,271,000 · $0.00"),
      maybeMeasured: Option.none(),
    },
  },
  {
    name: "nothing reported is unknown, never 0",
    line: {},
    texts: { used: "unknown", maybeIncluded: Option.none(), maybeProjected: Option.none(), maybeMeasured: Option.none() },
  },
  {
    name: "a cost without a projected value",
    line: { value: 1, projectedCost: 12.5 },
    texts: { used: "1", maybeIncluded: Option.none(), maybeProjected: Option.some("Projected $12.50"), maybeMeasured: Option.none() },
  },
  { name: "none used", line: { value: 0 }, texts: { used: "0", maybeIncluded: Option.none(), maybeProjected: Option.none(), maybeMeasured: Option.none() } },
])("a line of the month, $name", ({ line, texts }) => {
  expect(billingLineTexts({ label: "Function calls", unit: "calls", ...line })).toEqual(texts);
});

test("a storage line says the UTC day it was measured on, which is the same day in Pacific time", () => {
  // A day the server counts in UTC, sent as its first instant: 4 PM on Dec 29 in Pacific time.
  const measuredOn = Date.UTC(2026, 11, 30);
  const line = { label: "Database storage", unit: "GB", value: 2, measuredOn };
  const maybeZone = Option.fromUndefinedOr(process.env["TZ"]);
  process.env["TZ"] = "America/Los_Angeles";
  try {
    expect(new Date(measuredOn).toLocaleDateString("en-US", { month: "short", day: "numeric" })).toBe("Dec 29");
    expect(billingLineTexts(line)).toEqual({
      used: "2 GB",
      maybeIncluded: Option.none(),
      maybeProjected: Option.none(),
      maybeMeasured: Option.some("Measured Dec 30"),
    });
  } finally {
    if (Option.isSome(maybeZone)) process.env["TZ"] = maybeZone.value;
    else delete process.env["TZ"];
  }
});

test("a line that is money says its projection once", () => {
  expect(billingLineTexts({ label: "AI Gateway", unit: "USD", value: 1.25, projectedValue: 38.75, projectedCost: 38.75 })).toEqual({
    used: "$1.25",
    maybeIncluded: Option.none(),
    maybeProjected: Option.some("Projected $38.75"),
    maybeMeasured: Option.none(),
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

describe("organization billing tier texts", () => {
  test("formats limit figures with units including calls", () => {
    expect(limitFigure({ unit: "GB", value: 15 })).toBe("15 GB");
    expect(limitFigure({ unit: "calls", value: 8_000_000 })).toBe("8,000,000 calls");
    expect(limitFigure({ unit: "GB-hours", value: 80 })).toBe("80 GB-hours");
  });

  test("classifies usage metrics as unknown, ok, warning (>=80%), and exceeded (>=100%)", () => {
    expect(tierUsageMetricTexts({ key: "database-io", label: "Database I/O", unit: "GB", warning: 12, limit: 15 })).toEqual({
      usageText: "unknown / 15 GB",
      warningText: "Warn at 12 GB",
      statusText: "Waiting for Convex reading",
      severity: "unknown",
      barPercent: 0,
      maybePercent: Option.none(),
    });

    expect(tierUsageMetricTexts({ key: "database-io", label: "Database I/O", unit: "GB", used: 6, warning: 12, limit: 15 })).toEqual({
      usageText: "6 GB / 15 GB",
      warningText: "Warn at 12 GB",
      statusText: "40% of monthly limit",
      severity: "ok",
      barPercent: 40,
      maybePercent: Option.some(40),
    });

    expect(tierUsageMetricTexts({ key: "database-io", label: "Database I/O", unit: "GB", used: 12.6, warning: 12, limit: 15 })).toEqual({
      usageText: "12.6 GB / 15 GB",
      warningText: "Warn at 12 GB",
      statusText: "⚠ Approaching limit · 84%",
      severity: "warning",
      barPercent: 84,
      maybePercent: Option.some(84),
    });

    expect(
      tierUsageMetricTexts({ key: "query-mutation-compute", label: "Query and mutation compute", unit: "GB-hours", used: 90, warning: 64, limit: 80 }),
    ).toEqual({
      usageText: "90 GB-hours / 80 GB-hours",
      warningText: "Warn at 64 GB-hours",
      statusText: "✕ Limit reached · 113%",
      severity: "exceeded",
      barPercent: 100,
      maybePercent: Option.some(113),
    });
  });

  test("formats tier comparison limits and Convex sync status with colorblind-safe symbols", () => {
    expect(tierLimitTexts({ key: "function-calls", label: "Function calls", unit: "calls", window: "month", warning: 6_400_000, disable: 8_000_000 })).toEqual({
      limitText: "8,000,000 calls / month",
      warningText: "Warn at 6,400,000 calls",
    });

    expect(limitsSyncText({ status: "pending" })).toEqual({ kind: "pending", text: "⏳ Syncing tier limits to Convex…" });
    expect(limitsSyncText({ status: "failed", attemptedAt: 1, reason: "HTTP 503" })).toEqual({
      kind: "failed",
      text: "⚠ Convex usage-limit sync failed · Retrying automatically on next sync",
    });
    const synced = limitsSyncText({ status: "synced", syncedAt: Date.UTC(2026, 11, 28, 5, 30) });
    expect(synced.kind).toBe("synced");
    expect(synced.text).toContain("✓ Limits synced to Convex");
  });

  test("returns actionable human-readable error copy and never bare Failed", () => {
    const missingErr = new Error("Could not find public function for 'billing:organization'");
    expect(isMissingBillingSummaryFunction(missingErr)).toBe(true);
    expect(isMissingBillingSummaryFunction(new ConvexServerFault({ server: "jive", kind: "functionNotFound", cause: missingErr }))).toBe(true);
    expect(isMissingBillingSummaryFunction(new TypeError("Network request failed"))).toBe(false);

    const offline = billingLoadError(new TypeError("Network request failed"));
    expect(offline.title).toBe("Couldn't load organization billing");
    expect(offline.detail).toContain("offline");
    expect(offline.canRetry).toBe(true);

    const typedOffline = billingLoadError(new ConvexNetworkError({ server: "jive", cause: new TypeError("Failed to fetch") }));
    expect(typedOffline.detail).toContain("offline");
    expect(typedOffline.canRetry).toBe(true);

    const dropped = billingLoadError(new ConnectionLost());
    expect(dropped.detail).toContain("dropped");
    expect(dropped.canRetry).toBe(true);

    const forbidden = billingLoadError(new ConvexError("This organization is unavailable to this account."));
    expect(forbidden.canRetry).toBe(false);

    const typedForbidden = billingLoadError(
      new ConvexRefusal({ server: "jive", data: "This organization is unavailable to this account.", cause: new Error("refused") }),
    );
    expect(typedForbidden.canRetry).toBe(false);

    const unknown = billingLoadError(new Error("unexpected"));
    expect(unknown.title).not.toBe("Failed");
    expect(unknown.canRetry).toBe(true);
  });
});
