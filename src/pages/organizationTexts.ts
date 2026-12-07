import type { Connector } from "../organizationConnectorsData";
import type { BillingLine } from "../organizationReads";
import { isCurrencyUnit, usageFigure } from "../usageFigure/format";

export const UNKNOWN = "unknown";

const figureOf = ({ unit, value }: { readonly unit: string; readonly value: number | undefined }): string =>
  value === undefined ? UNKNOWN : usageFigure({ unit, currentMonth: value });

const dollars = (value: number): string => usageFigure({ unit: "dollars", currentMonth: value });

/** A line of the month: what was used, what the plan includes of it, and what the month will come to, as used so far. */
export function billingLineTexts({ unit, value, included, projectedValue, projectedCost }: BillingLine): { readonly used: string; readonly included?: string; readonly projected?: string } {
  const projected = [...(projectedValue === undefined || (isCurrencyUnit(unit) && projectedCost !== undefined) ? [] : [figureOf({ unit, value: projectedValue })]), ...(projectedCost === undefined ? [] : [dollars(projectedCost)])];
  return {
    used: figureOf({ unit, value }),
    ...(included === undefined ? {} : { included: `Included ${figureOf({ unit, value: included })}` }),
    ...(projected.length === 0 ? {} : { projected: `Projected ${projected.join(" · ")}` }),
  };
}

export const costText = (cost: number | undefined): string => cost === undefined ? UNKNOWN : dollars(cost);

/** `Jan 1`, the day a month ends by its own calendar, UTC. */
export const monthEndText = (at: number): string => new Date(at).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

/** `Dec 1, 2026`, of a day written `2026-12-01`. */
export const dayText = (day: string): string => new Date(`${day}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

/** Unknown usage and a positive projection stay visible even if nothing has been used yet. */
export const hasZeroUsage = ({ value, projectedValue, projectedCost }: BillingLine): boolean =>
  value === 0 && (projectedValue ?? 0) === 0 && (projectedCost ?? 0) === 0;

/** `(2 installed, 1 connected)`: how many connectors of a kind the organization installs, and how many of those have a connection. */
export const connectorKindDetail = (connectors: ReadonlyArray<Pick<Connector, "connections">>): string =>
  `(${connectors.length} installed, ${connectors.filter(({ connections }) => connections.length > 0).length} connected)`;
