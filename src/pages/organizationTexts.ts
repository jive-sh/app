import { Array as Arr, Option } from "effect";
import { AccessTokenUnreachable, ConnectionLost, ConvexNetworkError, ConvexRefusal, ConvexServerFault, isNetworkErrorMessage } from "../convex/errors";
import { ConvexError } from "../convex/functions";
import type { BillingLine, BillingTierLimit, TierUsageMetric, UsageLimitsSync } from "../organizationReads";
import { isOrganizationRefused } from "../problem";
import { isCurrencyUnit, usageFigure } from "../usageFigure/format";
import { UNKNOWN } from "./deviceTexts";

const dollars = (value: number): string => usageFigure({ unit: "dollars", currentMonth: value });

/** `Jan 1`: the UTC day of a moment, so a day the server counts in UTC reads the same in every time zone. */
const utcDayText = (at: number): string => new Date(at).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

export interface BillingLineTexts {
  readonly used: string;
  readonly maybeIncluded: Option.Option<string>;
  readonly maybeProjected: Option.Option<string>;
  /** The UTC day a storage line was measured on, when the server says (`measuredOn`, the day's first instant). */
  readonly maybeMeasured: Option.Option<string>;
}

/** A line of the month: what was used, what the plan includes of it, and what the month will come to, as used so far. */
export function billingLineTexts(line: BillingLine): BillingLineTexts {
  const figureOf = (value: number) => usageFigure({ unit: line.unit, currentMonth: value });
  const maybeCost = Option.fromUndefinedOr(line.projectedCost);
  // A line that is money says its projection once.
  const maybeProjectedValue = Option.filter(Option.fromUndefinedOr(line.projectedValue), () => !isCurrencyUnit(line.unit) || Option.isNone(maybeCost));
  const projected = Arr.getSomes([Option.map(maybeProjectedValue, figureOf), Option.map(maybeCost, dollars)]);
  return {
    used: Option.match(Option.fromUndefinedOr(line.value), { onNone: () => UNKNOWN, onSome: figureOf }),
    maybeIncluded: Option.map(Option.fromUndefinedOr(line.included), (included) => `Included ${figureOf(included)}`),
    maybeProjected: projected.length === 0 ? Option.none() : Option.some(`Projected ${projected.join(" · ")}`),
    maybeMeasured: Option.map(Option.fromUndefinedOr(line.measuredOn), (measuredOn) => `Measured ${utcDayText(measuredOn)}`),
  };
}

export const costText = (maybeCost: Option.Option<number>): string => Option.match(maybeCost, { onNone: () => UNKNOWN, onSome: dollars });

/** `Jan 1`, the day a month ends by its own calendar, UTC. */
export const monthEndText = utcDayText;

/** `Dec 1, 2026`, of a day written `2026-12-01`. */
export const dayText = (day: string): string =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

/** Formats a usage limit value with its unit, including "calls" explicitly so counts never appear unitless. */
export function limitFigure({ unit, value }: { readonly unit: string; readonly value: number }): string {
  const base = usageFigure({ unit, currentMonth: value });
  return unit === "calls" ? `${base} calls` : base;
}

export type TierUsageSeverity = "unknown" | "ok" | "warning" | "exceeded";

export interface TierUsageMetricTexts {
  readonly usageText: string;
  readonly warningText: string;
  readonly statusText: string;
  readonly severity: TierUsageSeverity;
  /** Progress bar percentage clamped to [0, 100]. */
  readonly barPercent: number;
  /** Unclamped rounded integer percentage for screen readers and labels, none when usage is unknown. */
  readonly maybePercent: Option.Option<number>;
}

/** Human-readable usage, percentage, and colorblind-safe severity state for one active-tier limit metric. */
export function tierUsageMetricTexts(metric: TierUsageMetric): TierUsageMetricTexts {
  const limitText = limitFigure({ unit: metric.unit, value: metric.limit });
  const warningText = `Warn at ${limitFigure({ unit: metric.unit, value: metric.warning })}`;
  const maybeUsed = Option.fromUndefinedOr(metric.used);
  if (Option.isNone(maybeUsed)) {
    return {
      usageText: `${UNKNOWN} / ${limitText}`,
      warningText,
      statusText: "Waiting for Convex reading",
      severity: "unknown",
      barPercent: 0,
      maybePercent: Option.none(),
    };
  }
  const used = maybeUsed.value;
  const usedText = limitFigure({ unit: metric.unit, value: used });
  const rawPercent = metric.limit > 0 ? Math.round((used / metric.limit) * 100) : 0;
  const barPercent = Math.min(100, Math.max(0, rawPercent));
  const severity: TierUsageSeverity = used >= metric.limit ? "exceeded" : used >= metric.warning ? "warning" : "ok";
  const statusText =
    severity === "exceeded"
      ? `✕ Limit reached · ${rawPercent}%`
      : severity === "warning"
        ? `⚠ Approaching limit · ${rawPercent}%`
        : `${rawPercent}% of monthly limit`;
  return {
    usageText: `${usedText} / ${limitText}`,
    warningText,
    statusText,
    severity,
    barPercent,
    maybePercent: Option.some(rawPercent),
  };
}

/** Formats one tier limit row for the tier comparison cards. */
export function tierLimitTexts(limit: BillingTierLimit): { readonly limitText: string; readonly warningText: string } {
  return {
    limitText: `${limitFigure({ unit: limit.unit, value: limit.disable })} / month`,
    warningText: `Warn at ${limitFigure({ unit: limit.unit, value: limit.warning })}`,
  };
}

/** Formats the Convex usage-limits sync state as human-readable text with a colorblind-safe symbol. */
export function limitsSyncText(sync: UsageLimitsSync): { readonly kind: "synced" | "pending" | "failed"; readonly text: string } {
  if (sync.status === "synced") {
    const syncedAt = new Date(sync.syncedAt).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" });
    return { kind: "synced", text: `✓ Limits synced to Convex · ${syncedAt} UTC` };
  }
  if (sync.status === "pending") {
    return { kind: "pending", text: "⏳ Syncing tier limits to Convex…" };
  }
  return { kind: "failed", text: "⚠ Convex usage-limit sync failed · Retrying automatically on next sync" };
}

const MISSING_BILLING_SUMMARY_PATTERN = /Could not find public function for ['"]billing:organization['"]/;

/** True only when an older `@jive-sh/server` deployment does not yet expose `billing:organization`. */
export const isMissingBillingSummaryFunction = (cause: unknown): boolean => {
  if (cause instanceof ConvexServerFault && cause.kind === "functionNotFound") {
    return cause.cause instanceof Error ? MISSING_BILLING_SUMMARY_PATTERN.test(cause.cause.message) : true;
  }
  return cause instanceof Error && MISSING_BILLING_SUMMARY_PATTERN.test(cause.message);
};

export interface BillingErrorCopy {
  readonly title: string;
  readonly detail: string;
  readonly canRetry: boolean;
}

/** Actionable human-readable billing error copy: states what failed, why, and how to recover (never bare "Failed"). */
export function billingLoadError(cause: unknown): BillingErrorCopy {
  if (isOrganizationRefused(cause)) {
    return {
      title: "Billing unavailable for this organization",
      detail: "This account does not have permission to view this organization's billing details.",
      canRetry: false,
    };
  }
  if (cause instanceof ConnectionLost) {
    return {
      title: "Couldn't load organization billing",
      detail: "The connection to Jive's server dropped before billing details arrived. Check your connection and try again.",
      canRetry: true,
    };
  }
  const message = cause instanceof Error ? cause.message : "";
  if (cause instanceof ConvexNetworkError || cause instanceof AccessTokenUnreachable || isNetworkErrorMessage(message)) {
    return {
      title: "Couldn't load organization billing",
      detail: "Your device appears to be offline or couldn't reach Jive's server. Reconnect to the internet and retry.",
      canRetry: true,
    };
  }
  if (cause instanceof ConvexRefusal || cause instanceof ConvexError) {
    return {
      title: "Couldn't load organization billing",
      detail: "Jive's server refused the billing request. Confirm you are signed in to an account with access and try again.",
      canRetry: true,
    };
  }
  return {
    title: "Couldn't load organization billing",
    detail: "Jive's server couldn't return billing tiers and usage right now. Try again in a moment.",
    canRetry: true,
  };
}
