import type { Page } from "playwright";
import type { OrganizationUsage } from "../../src/session";
import { inBrowser } from "./browser";

/** Answers `organizations:usage` in the browser: a deployment with figures exists only in Convex's cloud, where no test may make one. */
export const answerUsage = (input: { readonly page: Page; readonly usage: ReadonlyArray<{ readonly name: string; readonly usage: OrganizationUsage }> }) =>
  inBrowser("answer the organizations' usage", () => input.page.route("**/api/action", async (route) => {
    const body = route.request().postDataJSON() as { readonly path?: string } | null;
    if (body?.path?.replace(".js:", ":") !== "organizations:usage") return await route.fallback();
    await route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify({ status: "success", value: input.usage, logLines: [] }) });
  }));
