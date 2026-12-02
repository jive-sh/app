import { Effect } from "effect";
import type { OrganizationUsage } from "../../src/session";
import { usageLines } from "../../src/usageFigure/format";
import { publishOrganizationSample } from "./localServer";

/** Feed measured usage into the local subscription without creating a deployment in Convex's cloud. */
export const publishUsage = Effect.fn(function* ({ name, usage }: {
  readonly name: string;
  readonly usage: Extract<OrganizationUsage, { status: "measured" }>;
}) {
  const labels = usageLines(usage.metrics);
  const month = new Date();
  yield* publishOrganizationSample({ name, sample: { kind: "billing", value: {
    status: "measured",
    complete: usage.seedStatus === "complete",
    monthEndsAt: Date.UTC(month.getUTCFullYear(), month.getUTCMonth() + 1, 1),
    prices: { url: "https://www.convex.dev/pricing", readOn: "2026-12-01", plan: "Professional" },
    lines: usage.metrics.map((metric, index) => ({ label: labels[index]!.label, unit: metric.unit, value: metric.currentMonth })),
  } } });
});
