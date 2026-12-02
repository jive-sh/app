import { convexSiteUrl, convexUrl } from "@jive-sh/server-client";
import { expect, test } from "bun:test";
import { Effect } from "effect";
import { mkdirSync } from "node:fs";
import { inBrowser, openWebsiteInBrowser } from "./support/browser";
import { serveWebsite } from "./support/website";

const organization = "fixture-org";
const repository = "fixture-owner/one-repository";
const packageName = "@fixture/published-package";
const code = "FAKE-CODE";
const matrix = [360, 412].flatMap((width) =>
  (["flat", "boxed"] as const).flatMap((style) => (["light", "dark"] as const).map((scheme) => ({ width, style, scheme }))),
);

test.each(matrix)("Connector groups at $width px in $scheme with $style tabs", async ({ width, style, scheme }) => {
  await Effect.runPromise(Effect.scoped(Effect.gen(function* () {
    const { origin } = yield* serveWebsite();
    const { page, pageErrors } = yield* openWebsiteInBrowser({
      origin, productionServerUrl: convexUrl, localServerUrl: origin,
      productionSiteUrl: convexSiteUrl, localSiteUrl: origin,
    });
    let owner = true;
    let authorized = false;
    let connected = false;
    let starts = 0;
    mkdirSync(".e2e/layout", { recursive: true });
    const capture = (name: string) => page.screenshot({ path: ".e2e/layout/connector-groups-" + [width, style, scheme, name].join("-") + ".png" });
    const categoryTab = page.getByRole("tablist", { name: "Connector category", exact: true }).getByRole("tab");
    const connectorTab = page.getByRole("tablist", { name: "Connector", exact: true }).getByRole("tab");
    const categoryList = page.getByRole("list", { name: "Connector categories", exact: true });
    const connectorList = page.getByRole("list", { name: "Connectors", exact: true });
    const category = async (name: string, add: boolean) => {
      await categoryTab.click();
      if (add) await categoryList.getByRole("button", { name: "+ New", exact: true }).click();
      await categoryList.getByRole("button", { name, exact: true }).click();
    };
    const catalog = () => ({
      canConnect: owner,
      categories: [
        { kind: "backend-host", name: "Backend host", packageName: "jive-abstract-connector-backend-host", connectors: [] },
        { kind: "git-host", name: "Git host", packageName: "jive-abstract-connector-git-host", connectors: [
          { system: "github", name: "GitHub", connectHosts: ["app"], resourceTypes: ["repository"], connections: connected ? [
            { connectionId: "hidden-github-id", accountName: "fixture-github", resources: [{ type: "repository", id: "hidden-repo-id", name: repository }] },
          ] : [] },
        ] },
        { kind: "package-registry", name: "Package registry", packageName: "jive-abstract-connector-package-registry", connectors: [
          { system: "npm", name: "npm", connectHosts: ["extension"], resourceTypes: ["package"], connections: [
            { connectionId: "hidden-npm-id", accountName: "fixture-npm", resources: [{ type: "package", id: "hidden-package-id", name: packageName }] },
          ] },
        ] },
        { kind: "task-board", name: "Task board", packageName: "jive-abstract-connector-task-board", connectors: [
          { system: "jira", name: "Jira", connectHosts: ["extension"], resourceTypes: ["board", "task"], connections: [] },
        ] },
      ],
    });

    yield* inBrowser("show the selected connector and its own resources", async () => {
      await page.setViewportSize({ width, height: width === 360 ? 640 : 915 });
      await page.emulateMedia({ colorScheme: scheme });
      await page.route("**/*", async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        if (url.origin === origin) return await route.continue();
        if (url.origin !== convexUrl && url.origin !== convexSiteUrl) return await route.abort();
        const headers = { "access-control-allow-origin": origin, "access-control-allow-headers": "*" };
        if (request.method() === "OPTIONS") return await route.fulfill({ status: 204, headers });
        if (url.pathname === "/device-check-in") return await route.fulfill({ status: 200, headers, json: { status: "recorded" } });
        const body = request.postDataJSON();
        const path = body?.path?.replace(".js:", ":");
        let value: unknown;
        switch (path) {
          case "sessions:renew": value = { username: "fixture-user", sessionExpiresAt: Date.now() + 60_000 }; break;
          case "accounts:me": value = { username: "fixture-user", createdAt: 0, passkeys: [] }; break;
          case "accounts:preferences": value = { appearance: "system", tabStyle: style }; break;
          case "organizations:list": value = [{ name: organization, codeRepositories: [] }]; break;
          case "organizations:connectorGroups":
            expect(body.args[0].name).toBe(organization);
            value = catalog();
            break;
          case "connections:connectable": value = { organizations: owner ? [organization] : [] }; break;
          case "connections:startGitHub":
            ++starts;
            value = { status: "started", requestId: "hidden-request", userCode: code, verificationUrl: "https://github.com/login/device",
              expiresAt: Date.now() + 90_000, pollAfterMs: 250 };
            break;
          case "connections:pollGitHub":
            if (authorized) { connected = true; value = { status: "connected", account: "fixture-github" }; }
            else value = { status: "pending", pollAfterMs: 250 };
            break;
          case "connections:disconnect":
            connected = false;
            value = { status: "disconnected" };
            break;
          default: return await route.abort();
        }
        await route.fulfill({ status: 200, headers, json: { status: "success", value, logLines: [] } });
      });
      await page.goto(origin + "/organizations");
      await page.getByRole("button", { name: "Sign in", exact: true }).waitFor();
      await capture("signed-out");
      await page.evaluate(() => sessionStorage.setItem("jive.session.token", "connector-groups-fixture"));
      await page.reload();
      await page.getByText(packageName, { exact: true }).waitFor();
      await page.getByText("fixture-npm", { exact: true }).waitFor();
      expect(await page.getByText(repository, { exact: true }).count()).toBe(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await capture("connected");
      await categoryTab.click();
      expect(await categoryList.getByRole("button").allTextContents()).toEqual(["✓ Package registry", "+ New"]);
      await capture("categories");
      await categoryList.getByRole("button", { name: "+ New", exact: true }).click();
      await categoryList.getByRole("button", { name: "Task board", exact: true }).waitFor();
      await capture("new-category");
      await categoryList.getByRole("button", { name: "Backend host", exact: true }).click();
      await page.getByText("None yet", { exact: true }).waitFor();
      await capture("empty-category");
      await category("Task board", true);
      await connectorTab.click();
      await connectorList.getByRole("button", { name: "+ New", exact: true }).click();
      await connectorList.getByRole("button", { name: "Jira", exact: true }).click();
      await page.getByText("Extension only", { exact: true }).waitFor();
      expect(await page.getByRole("button", { name: "Connect Jira", exact: true }).count()).toBe(0);
      await capture("jira");
    });

    yield* inBrowser("keep a GitHub request while switching categories", async () => {
      await category("Git host", true);
      await connectorTab.click();
      await connectorList.getByRole("button", { name: "+ New", exact: true }).click();
      await capture("new-connector");
      await connectorList.getByRole("button", { name: "GitHub", exact: true }).click();
      const connect = page.getByRole("button", { name: "Connect GitHub", exact: true });
      await connect.waitFor();
      await capture("connect");
      await connect.click();
      await page.getByText(code, { exact: true }).waitFor();
      await category("Package registry", false);
      await page.getByText(packageName, { exact: true }).waitFor();
      await page.getByText(code, { exact: true }).waitFor({ state: "hidden" });
      await category("Git host", true);
      await page.getByText(code, { exact: true }).waitFor();
      expect(starts).toBe(1);
      await capture("pending");
      authorized = true;
      await page.getByText(repository, { exact: true }).waitFor();
      const disconnect = page.getByRole("button", { name: "Disconnect GitHub", exact: true });
      await disconnect.waitFor();
      expect(await page.locator("body").innerText()).not.toContain("hidden-");
      owner = false;
      await page.reload();
      await category("Git host", false);
      await page.getByText(repository, { exact: true }).waitFor();
      expect(await disconnect.count()).toBe(0);
      await capture("member");
    });
    expect(pageErrors).toEqual([]);
  })));
}, 50_000);
