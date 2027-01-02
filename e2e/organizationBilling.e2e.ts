import { convexSiteUrl, convexUrl } from "@jive-sh/server-client";
import { expect, test } from "bun:test";
import { Effect } from "effect";
import { inBrowser, openWebsiteInBrowser } from "./support/browser";
import { fail, playServers, UNREACHABLE, type ServerCall } from "./support/playServers";
import { textOf } from "./support/read";
import { serveWebsite } from "./support/website";

const ORGANIZATION = "jive-sh";

const TIERS = [
  {
    id: "free",
    name: "Free",
    description: "Starter monthly per-deployment limits for new managed organizations.",
    limits: [
      { key: "database-io", label: "Database I/O", unit: "GB", window: "month", warning: 4, disable: 5 },
      { key: "function-calls", label: "Function calls", unit: "calls", window: "month", warning: 1_600_000, disable: 2_000_000 },
      { key: "data-egress", label: "Data egress", unit: "GB", window: "month", warning: 4, disable: 5 },
      { key: "query-mutation-compute", label: "Query and mutation compute", unit: "GB-hours", window: "month", warning: 20, disable: 25 },
    ],
  },
  {
    id: "pro",
    name: "Pro",
    description: "Standard monthly limits sized so active organizations stay within team allowance.",
    limits: [
      { key: "database-io", label: "Database I/O", unit: "GB", window: "month", warning: 12, disable: 15 },
      { key: "function-calls", label: "Function calls", unit: "calls", window: "month", warning: 6_400_000, disable: 8_000_000 },
      { key: "data-egress", label: "Data egress", unit: "GB", window: "month", warning: 12, disable: 15 },
      { key: "query-mutation-compute", label: "Query and mutation compute", unit: "GB-hours", window: "month", warning: 64, disable: 80 },
    ],
  },
  {
    id: "scale",
    name: "Scale",
    description: "High-throughput monthly limits matching the full Convex Pro monthly allowance.",
    limits: [
      { key: "database-io", label: "Database I/O", unit: "GB", window: "month", warning: 40, disable: 50 },
      { key: "function-calls", label: "Function calls", unit: "calls", window: "month", warning: 20_000_000, disable: 25_000_000 },
      { key: "data-egress", label: "Data egress", unit: "GB", window: "month", warning: 40, disable: 50 },
      { key: "query-mutation-compute", label: "Query and mutation compute", unit: "GB-hours", window: "month", warning: 200, disable: 250 },
    ],
  },
];

const BILLING_SUMMARY = {
  hosting: "managed",
  tier: "pro",
  tiers: TIERS,
  limitsSync: { status: "synced", syncedAt: Date.UTC(2026, 11, 28, 5, 30) },
  usage: {
    status: "measured",
    complete: true,
    monthEndsAt: Date.UTC(2027, 0, 1),
    sampledAt: Date.UTC(2026, 11, 28, 5, 30),
    metrics: [
      { key: "database-io", label: "Database I/O", unit: "GB", used: 12.6, warning: 12, limit: 15 },
      { key: "function-calls", label: "Function calls", unit: "calls", used: 3_200_000, warning: 6_400_000, limit: 8_000_000 },
      { key: "data-egress", label: "Data egress", unit: "GB", used: 15.4, warning: 12, limit: 15 },
      { key: "query-mutation-compute", label: "Query and mutation compute", unit: "GB-hours", used: 24, warning: 64, limit: 80 },
    ],
    lines: [
      { label: "Database I/O", unit: "GB", value: 12.6, included: 50, projectedValue: 14, projectedCost: 0 },
      { label: "Function calls", unit: "calls", value: 3_200_000, included: 25_000_000, projectedValue: 3_550_000, projectedCost: 0 },
      { label: "Data egress", unit: "GB", value: 15.4, included: 50, projectedValue: 17.1, projectedCost: 0 },
      { label: "Query and mutation compute", unit: "GB-hours", value: 24, projectedValue: 26.6, projectedCost: 0 },
      { label: "AI Gateway", unit: "USD", value: 2.5, projectedValue: 2.75, projectedCost: 2.75 },
    ],
    projectedCost: 2.75,
    prices: { plan: "Professional", readOn: "2026-12-01", url: "https://www.convex.dev/pricing" },
  },
};

test("Organization Billing displays active tier, usage progress against limits, tier comparison, and actionable error recovery", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const { origin } = yield* serveWebsite();
        const { page, pageErrors } = yield* openWebsiteInBrowser({
          origin,
          productionServerUrl: convexUrl,
          localServerUrl: origin,
          productionSiteUrl: convexSiteUrl,
          localSiteUrl: origin,
        });

        let failBilling = true;
        let billingUsage: typeof BILLING_SUMMARY.usage | { readonly status: "loading" } | { readonly status: "unavailable" } = BILLING_SUMMARY.usage;
        let limitsSync: typeof BILLING_SUMMARY.limitsSync | { readonly status: "pending" } = BILLING_SUMMARY.limitsSync;
        let appearance: "dark" | "light" = "dark";

        const answer = (call: ServerCall): unknown => {
          switch (call.name) {
            case "sessions:renew":
              return { username: "alex", sessionExpiresAt: Date.now() + 3_600_000 };
            case "accounts:me":
              return { username: "alex", createdAt: 0, passkeys: [] };
            case "accounts:preferences":
              return { appearance, tabStyle: "flat" };
            case "linkedDevices:list":
              return { activeWithinMs: 300_000, devices: [] };
            case "organizations:list":
              return [{ name: ORGANIZATION, codeRepositories: [], convexServer: { hosting: "managed", url: convexUrl } }];
            case "billing:payer":
              return { kind: "jive" };
            case "billing:organization":
              if (failBilling) return fail("Network request failed");
              return { ...BILLING_SUMMARY, limitsSync, usage: billingUsage };
            default:
              return UNREACHABLE;
          }
        };

        yield* inBrowser("verify cold-load actionable error state and recovery on Retry at phone width (412x915) in dark theme", async () => {
          await page.setViewportSize({ width: 412, height: 915 });
          await page.addInitScript(() => sessionStorage.setItem("jive.session.token", "billing-e2e-fixture"));
          await playServers(page, { origin, answer });
          await page.goto(`${origin}/organizations?name=${ORGANIZATION}&tab=billing`);
          await page.getByText("Couldn't load organization billing", { exact: true }).waitFor();
          await page.getByRole("button", { name: "Retry", exact: true }).waitFor();
          failBilling = false;
          await page.getByRole("button", { name: "Retry", exact: true }).click();
          await page.getByText("✓ Pro", { exact: true }).waitFor();
          await page.getByText("Limits per tier", { exact: true }).waitFor();
        });

        yield* inBrowser("verify active tier, sync status, usage bars, and all three tier cards", async () => {
          await page.getByText("✓ Limits synced to Convex", { exact: false }).waitFor();
          await page.getByText("12.6 GB / 15 GB", { exact: true }).waitFor();
          await page.getByText("⚠ Approaching limit · 84%", { exact: true }).waitFor();
          await page.getByText("3,200,000 calls / 8,000,000 calls", { exact: true }).waitFor();
          await page.getByText("40% of monthly limit", { exact: true }).waitFor();
          await page.getByText("15.4 GB / 15 GB", { exact: true }).waitFor();
          await page.getByText("✕ Limit reached · 103%", { exact: true }).waitFor();
          await page.getByRole("group", { name: "Free tier" }).getByText("5 GB / month", { exact: true }).first().waitFor();
          await page.getByRole("group", { name: "Pro tier" }).getByText("✓ Current", { exact: true }).waitFor();
          await page.getByRole("group", { name: "Scale tier" }).getByText("50 GB / month", { exact: true }).first().waitFor();
          expect(await page.getByRole("group", { name: "Hosting", exact: true }).count()).toBe(0);
          const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
          expect(overflow).toBe(false);
        });

        yield* inBrowser("preserve cached billing summary across reload during a transient outage", async () => {
          failBilling = true;
          await page.reload();
          await page.getByText("✓ Pro", { exact: true }).waitFor();
          await page.getByText("Limits per tier", { exact: true }).waitFor();
          failBilling = false;
        });

        yield* inBrowser("verify light theme renders cleanly at phone width", async () => {
          appearance = "light";
          await page.reload();
          await page.getByText("✓ Pro", { exact: true }).waitFor();
          await page.getByText("Limits per tier", { exact: true }).waitFor();
        });

        yield* inBrowser("verify first-sample and unavailable usage messages describe hourly checks without a five-minute promise", async () => {
          const loadingMessage = "Waiting for the first usage sample from Convex. Usage is checked hourly and appears once Convex returns a sample.";
          limitsSync = { status: "pending" };
          billingUsage = { status: "loading" };
          await page.reload();
          const currentUsage = page.getByRole("group", { name: "Current usage", exact: true });
          await currentUsage.getByText(loadingMessage, { exact: true }).waitFor();
          expect(await textOf(currentUsage)).not.toMatch(/5 minutes|five minutes/i);
          expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false);

          const unavailableMessage =
            "Convex did not return usage metrics for this deployment. Usage is checked hourly and appears once Convex returns a sample.";
          limitsSync = BILLING_SUMMARY.limitsSync;
          billingUsage = { status: "unavailable" };
          await page.reload();
          await currentUsage.getByText("Temporarily unavailable", { exact: true }).waitFor();
          await currentUsage.getByText(unavailableMessage, { exact: true }).waitFor();
          expect(await textOf(currentUsage)).not.toMatch(/5 minutes|five minutes/i);
          expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false);
        });

        expect(pageErrors).toEqual([]);
      }),
    ),
  );
}, 90_000);
