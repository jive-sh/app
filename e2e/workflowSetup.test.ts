import { convexSiteUrl, convexUrl } from "@jive-sh/server-client";
import { expect, test } from "bun:test";
import { Effect } from "effect";
import { mkdirSync } from "node:fs";
import { ORGANIZATION_DEPENDENCY_ADD_ENABLED } from "../src/organizationDependencyAdd";
import { inBrowser, openWebsiteInBrowser } from "./support/browser";
import { fixtureGitHubGroup, publicIndex } from "./support/connectorGroups";
import { serveWebsite } from "./support/website";

const name = "fixture-organization";
const packageName = "jive-agentic-workflow-example";
const snapshot = { status: "read", resourceBindings: [], workflows: [
  { name: "Skill refinement", running: 2, waiting: 1, ends: [{ name: "Installed", count: 8 }] },
  { name: "Another workflow", running: 5, waiting: 3, ends: [{ name: "Rejected", count: 12 }] },
] };
const views = [{ width: 360, scheme: "dark", style: "flat" }, { width: 412, scheme: "light", style: "boxed" }] as const;

test.each(views)("workflow picker on a $width px phone", async ({ width, scheme, style }) => {
  await Effect.runPromise(Effect.scoped(Effect.gen(function* () {
    const { origin } = yield* serveWebsite();
    const { page, pageErrors } = yield* openWebsiteInBrowser({
      origin, productionServerUrl: convexUrl, localServerUrl: origin, productionSiteUrl: convexSiteUrl, localSiteUrl: origin,
    });
    const deadline = Date.now() + 90_000;
    let connected = false;
    const folder = ".e2e/layout";
    mkdirSync(folder, { recursive: true });
    const shot = async (frame: string) => {
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await page.screenshot({ path: folder + "/workflow-setup-" + width + "-" + frame + ".png" });
    };
    yield* inBrowser("provide workflow and connector server replies", async () => {
      await page.setViewportSize({ width, height: width === 360 ? 640 : 915 });
      await page.emulateMedia({ colorScheme: scheme });
      await page.addInitScript(() => sessionStorage.setItem("jive.session.token", "workflow-setup-fixture"));
      await page.route("**/*", async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        if (url.origin === origin) return await route.continue();
        if (url.origin !== convexUrl && url.origin !== convexSiteUrl) return await route.abort();
        const headers = { "access-control-allow-origin": origin, "access-control-allow-headers": "*" };
        if (request.method() === "OPTIONS") return await route.fulfill({ status: 204, headers });
        if (url.pathname === "/device-check-in") return await route.fulfill({ status: 200, headers, json: { status: "recorded" } });
        const body = request.postDataJSON();
        const args = body?.args?.[0];
        let value: unknown;
        switch (body?.path?.replace(".js:", ":")) {
          case "sessions:renew": value = { username: "fixture-user", sessionExpiresAt: deadline }; break;
          case "accounts:me": value = { username: "fixture-user", createdAt: 0, passkeys: [] }; break;
          case "accounts:preferences": value = { appearance: "system", tabStyle: style }; break;
          case "organizations:list": value = [{ name, codeRepositories: [] }]; break;
          case "organizations:workflowsSnapshot":
            value = connected ? { ...snapshot, resourceBindings: [{
              workflow: "Another workflow", resource: "source", provider: "git-host", type: "repository",
              connection: "fixture-connection", instance: "repo:org/primary",
            }] } : snapshot;
            break;
          case "organizations:workflowCatalog":
            value = { canManage: true, packages: [{
              name: packageName, npmUrl: "https://www.npmjs.com/package/" + packageName, version: "1.0.0", status: "ready",
              workflows: [{ name: "Example", resources: [{
                name: "source", provider: "git-host", type: "repository", connectorPresent: connected,
                binding: connected ? { connectionId: "fixture-connection", resourceId: "repo:org/primary", resourceName: "org/primary" } : null,
              }, {
                name: "site", provider: "git-host", type: "repository", connectorPresent: connected,
                binding: connected ? { connectionId: "fixture-connection", resourceId: "repo:org/alternate", resourceName: "org/alternate" } : null,
              }] }],
            }] };
            break;
          case "organizations:connectorGroups":
            value = fixtureGitHubGroup({ connected, owner: true, repositories: ["org/primary", "org/alternate"] });
            break;
          case "packageIndex:list": value = publicIndex(args?.kind); break;
          case "connections:start":
            expect(args).toEqual({ sessionToken: "workflow-setup-fixture", organizationName: name, system: "github", inputs: {} });
            value = { status: "waiting", requestId: "fixture-request", step: {
              kind: "device-code", userCode: "DEMO-CODE", verificationUrl: "https://github.com/login/device", expiresAt: deadline, pollAfterMs: 250,
            } };
            break;
          case "connections:poll":
            connected = true;
            value = { status: "completed", step: { kind: "done", connectionId: "fixture-connection" } };
            break;
          default: return await route.abort();
        }
        await route.fulfill({ status: 200, headers, json: { status: "success", value, logLines: [] } });
      });
    });

    yield* inBrowser("select an installed workflow", async () => {
      const button = (name: string) => page.getByRole("button", { name, exact: true });
      const dropdown = page.getByRole("tablist", { name: "Organization workflow", exact: true }).getByRole("tab");
      const list = page.getByRole("list", { name: "Organization workflows", exact: true });
      await page.goto(origin + "/organizations?name=" + name + "&tab=workflows");
      await page.getByText("Installed · 8").waitFor();
      await page.getByText("No connectors", { exact: true }).waitFor();
      await shot("installed");
      await dropdown.click();
      expect(await list.getByRole("button").allTextContents()).toEqual(["✓ Skill refinement", "Another workflow", ...(ORGANIZATION_DEPENDENCY_ADD_ENABLED ? ["+ Add workflow"] : [])]);
      await shot("installed-list");
      await list.getByRole("button", { name: "Another workflow", exact: true }).click();
      await page.getByText("5 running", { exact: true }).waitFor();
      await page.getByText("Rejected · 12", { exact: true }).waitFor();
      if (!ORGANIZATION_DEPENDENCY_ADD_ENABLED) return;
      await dropdown.click();
      await list.getByRole("button", { name: "+ Add workflow", exact: true }).click();
      await button("Workflow").click();
      await shot("catalog");
      await page.getByRole("list", { name: "Workflow options" }).getByRole("button", { name: "Example", exact: true }).click();
      await page.getByText("Connect a git host first.", { exact: true }).waitFor();
      expect(await button("Add workflow").isDisabled()).toBe(true);
      const missing = page.getByRole("group", { name: "Git host", exact: true });
      await missing.getByText("No connector yet", { exact: true }).waitFor();
      expect(await missing.getByRole("button", { name: "Add git host connector", exact: true }).count()).toBe(1);
      expect(await missing.getByText("Source · Repository", { exact: true }).count()).toBe(1);
      expect(await missing.getByText("Site · Repository", { exact: true }).count()).toBe(1);
      await shot("missing-connector");
      await button("Add git host connector").click();
      await button("Back to Example").waitFor();
      expect(await button("Kind").innerText()).toContain("Git host");
      await shot("add-connector");
      await button("Back to Example").click();
      await page.getByText("Connect a git host first.", { exact: true }).waitFor();
      await button("Add git host connector").click();
      await button("Connect GitHub").click();
      const github = page.getByRole("group", { name: "GitHub", exact: true });
      await github.getByText("✓ GitHub", { exact: true }).waitFor();
      expect(await github.getByText("Git host", { exact: true }).count()).toBe(1);
      expect(await github.getByRole("button", { name: "Site resource", exact: true }).innerText()).toContain("org/alternate");
      expect(await page.getByRole("group", { name: "GitHub", exact: true }).count()).toBe(1);
      expect(await button("Workflow").innerText()).toContain("Example");
      await button("Source resource").click();
      const resources = page.getByRole("list", { name: "Source resource options" });
      expect(await resources.getByRole("button").allTextContents()).toEqual(["✓ org/primary", "org/alternate"]);
      await shot("resource-picker");
      await resources.getByRole("button", { name: "org/alternate", exact: true }).click();
      expect(await button("Source resource").innerText()).toContain("org/alternate");
      expect(await button("Add workflow").isDisabled()).toBe(true);
      await shot("resources-ready");
      await dropdown.click();
      await list.getByRole("button", { name: "Another workflow", exact: true }).click();
      await page.getByText("✓ GitHub · org/primary", { exact: true }).waitFor();
      await shot("installed-binding");
    });
    expect(pageErrors).toEqual([]);
  })));
}, 45_000);
