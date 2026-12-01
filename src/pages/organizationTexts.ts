import type { BillingLine, RepositoryName, WorkflowSummary } from "../organizationReads";
import { isCurrencyUnit, usageFigure } from "../usageFigure/format";
import { momentText } from "./deviceTexts";

/** `Nov 28, 3:14 PM`; in another year, the day and that year. Its spaces don't break, so a narrow screen wraps before it and never inside. */
const whenText = ({ at, now }: { readonly at: number; readonly now: number }): string =>
  (new Date(at).getFullYear() === new Date(now).getFullYear() ? momentText(at) : new Date(at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })).replaceAll(" ", " ");

const count = (n: number): string => n.toLocaleString("en-US");

export const repositoryText = ({ owner, name }: RepositoryName): string => `${owner}/${name}`;

/** A package's second line: its repository, and when it was last made ready on npm. */
export const packageDetail = ({ codeRepository, lastProvisionedAt, now }: { readonly codeRepository: RepositoryName; readonly lastProvisionedAt: number; readonly now: number }): string =>
  `${repositoryText(codeRepository)} · Ready ${whenText({ at: lastProvisionedAt, now })}`;

/** A workflow's second line: what its tasks are doing, then where the others rest. */
export const workflowText = ({ running, waiting, ends }: WorkflowSummary): string =>
  [`${count(running)} running`, `${count(waiting)} waiting`, ...ends.map((end) => `${count(end.count)} ${end.name}`)].join(" · ");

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
