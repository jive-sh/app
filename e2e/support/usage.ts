import { Array as Arr, Effect } from "effect";
import type { OrganizationUsage } from "../../src/session";
import { usageLines } from "../../src/usageFigure/format";
import { publishOrganizationSample } from "./localServer";

/** Feed measured usage into the local subscription without creating a deployment in Convex's cloud. */
export const publishUsage = Effect.fn(function* ({
  name,
  usage,
}: {
  readonly name: string;
  readonly usage: Extract<OrganizationUsage, { status: "measured" }>;
}) {
  const labels = usageLines(usage.metrics);
  const month = new Date();
  yield* publishOrganizationSample({
    name,
    sample: {
      kind: "billing",
      value: {
        status: "measured",
        complete: usage.seedStatus === "complete",
        monthEndsAt: Date.UTC(month.getUTCFullYear(), month.getUTCMonth() + 1, 1),
        prices: { url: "https://www.convex.dev/pricing", readOn: "2026-12-01", plan: "Professional" },
        lines: Arr.zip(usage.metrics, labels).map(([metric, { label }]) => ({ label, unit: metric.unit, value: metric.currentMonth })),
      },
    },
  });
});

/** Keep the measured layout fixture stable when the real background sampler refreshes it. */
export const serveBillingFixture = Effect.fn(function* (usage: Extract<OrganizationUsage, { status: "measured" }>) {
  const metrics = Object.fromEntries(usage.metrics.map(({ metric, unit, currentMonth }) => [metric, { unit, usage: { current_month: currentMonth } }]));
  const provider = yield* Effect.acquireRelease(
    Effect.sync(() =>
      Bun.serve({
        hostname: "127.0.0.1",
        port: 0,
        fetch(request) {
          if (new URL(request.url).pathname !== "/api/v1/get_current_usage") return new Response("", { status: 404 });
          return Response.json({ seedStatus: usage.seedStatus, metrics });
        },
      }),
    ),
    (provider) => Effect.promise(() => provider.stop(true)),
  );
  return provider.url.origin;
});
