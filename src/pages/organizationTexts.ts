import { Array as Arr, Option } from "effect";
import type { BillingLine } from "../organizationReads";
import { isCurrencyUnit, usageFigure } from "../usageFigure/format";
import { UNKNOWN } from "./deviceTexts";

const dollars = (value: number): string => usageFigure({ unit: "dollars", currentMonth: value });

export interface BillingLineTexts {
  readonly used: string;
  readonly maybeIncluded: Option.Option<string>;
  readonly maybeProjected: Option.Option<string>;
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
  };
}

export const costText = (maybeCost: Option.Option<number>): string => Option.match(maybeCost, { onNone: () => UNKNOWN, onSome: dollars });

/** `Jan 1`, the day a month ends by its own calendar, UTC. */
export const monthEndText = (at: number): string => new Date(at).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

/** `Dec 1, 2026`, of a day written `2026-12-01`. */
export const dayText = (day: string): string =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
