import type { Page } from "playwright";
import type { OrganizationUsage } from "../../src/session";
import { usageLines } from "../../src/usageFigure/format";
import { inBrowser } from "./browser";

/** Answers `organizations:billing` in the browser: a deployment with figures exists only in Convex's cloud, where no test may make one. */
export const answerUsage = (input: { readonly page: Page; readonly usage: ReadonlyArray<{ readonly name: string; readonly usage: OrganizationUsage }> }) =>
  inBrowser("answer the organizations' usage", () => input.page.route("**/api/action", async (route) => {
    const request = route.request().postDataJSON() as { readonly path?: string; readonly args?: ReadonlyArray<unknown> };
    if (request?.path?.replace(".js:", ":") !== "organizations:billing") return await route.fallback();
    const name = (request.args?.[0] as { name?: string } | undefined)?.name;
    const usage = input.usage.find((entry) => entry.name === name)?.usage;
    if (usage?.status !== "measured") return await route.fallback();
    const labels = usageLines(usage.metrics);
    const value = { hosting: "managed", usage: {
      status: "measured", complete: usage.seedStatus === "complete", monthEndsAt: Date.UTC(2027, 0, 1),
      prices: { url: "https://www.convex.dev/pricing", readOn: "2026-12-01", plan: "Professional" },
      lines: usage.metrics.map((metric, index) => ({ label: labels[index]!.label, unit: metric.unit, value: metric.currentMonth })),
    } };
    await route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify({ status: "success", value, logLines: [] }) });
  }));
