import { convexSiteUrl, convexUrl } from "@jive-sh/server-client";
import { expect, test } from "bun:test";
import { Effect } from "effect";
import { mkdirSync } from "node:fs";
import { inBrowser, openWebsiteInBrowser } from "./support/browser";
import { chooseGitHub, fixtureGitHubGroup, publicIndex } from "./support/connectorGroups";
import { serveWebsite } from "./support/website";

const organization = "fixture-org";
const sessionToken = "connector-groups-fixture";
const repository = "fixture-owner/one-repository";
const packageName = "@fixture/published-package";
const code = "FAKE-CODE";
const approvalUrl = "https://example.com/connector-approve";
const npmApprovalUrl = "https://example.com/npm/complete-approval";
const indexed = ["jive-abstract-connector", "jive-abstract-connector-backend-host", "jive-abstract-connector-compute",
  "jive-abstract-connector-domain-host", "jive-abstract-connector-git-host", "jive-abstract-connector-package-registry",
  "jive-abstract-connector-static-site-host", "jive-abstract-connector-task-board", "jive-abstract-organization",
  "jive-connector-backend-host-convex", "jive-connector-compute-digitalocean", "jive-connector-domain-host-cloudflare",
  "jive-connector-git-host-github", "jive-connector-package-registry-npm", "jive-connector-static-site-host-github-pages", "jive-connector-task-board-jira"];
const regions = ["atl1", "nyc2", "ams3", "ric1", "mkc1", "mem1"];
const matrix = [360, 412].flatMap((width) =>
  (["flat", "boxed"] as const).flatMap((style) => (["light", "dark"] as const).map((scheme) => ({ width, style, scheme }))),
);

test.each(matrix)("Connector form at $width px in $scheme with $style tabs", async ({ width, style, scheme }) => {
  await Effect.runPromise(Effect.scoped(Effect.gen(function* () {
    const { origin } = yield* serveWebsite();
    const { page, pageErrors } = yield* openWebsiteInBrowser({
      origin, productionServerUrl: convexUrl, localServerUrl: origin, productionSiteUrl: convexSiteUrl, localSiteUrl: origin,
    });
    let owner = true;
    let githubConnected = false;
    let githubApproved = false;
    let oauthApproved = false;
    let oauthStarted = 0;
    let oauthConnected = false;
    let githubStarted = 0;
    let npmStarted = 0;
    const deadline = Date.now() + 90_000;
    const waiting = (system: string) => ({ status: "waiting", requestId: `private-${system}`, step: {
      expiresAt: deadline, pollAfterMs: 250,
      ...(system === "digitalocean" ? { kind: "oauth-pkce", authorizationUrl: approvalUrl }
        : { kind: "device-code", userCode: system === "github" ? code : "", verificationUrl: "https://example.com/approval",
          ...(system === "npm" ? { verificationUrlComplete: npmApprovalUrl } : {}) }),
    } });
    const completed = (connectionId: string) => ({ status: "completed", step: { kind: "done", connectionId } });
    const catalog = () => ({ canConnect: owner, categories: [
      ...fixtureGitHubGroup({ connected: githubConnected, owner, repositories: [repository] }).categories,
      { kind: "package-registry", name: "Package registry", connectors: [{ system: "npm", name: "npm", connectHosts: ["extension"], resourceTypes: ["package"],
        connect: { inputs: [], steps: [{ kind: "device-code" }, { kind: "done" }] },
        connections: [{ connectionId: "hidden-npm-id", accountName: "fixture-npm", resources: [{ type: "package", id: "hidden-package-id", name: packageName }] }],
      }] },
      { kind: "compute", name: "Compute", connectors: [{ system: "digitalocean", name: "DigitalOcean", connectHosts: ["app"], resourceTypes: ["worker"],
        connect: { inputs: [{ name: "region", input: { _tag: "Choice", options: regions } }], steps: [{ kind: "oauth-pkce" }, { kind: "done" }] },
        connections: oauthConnected ? [
          { connectionId: "compute:older", accountName: "A different team", resources: [] },
          { connectionId: "compute:new", accountName: "Your DigitalOcean team", resources: [] },
        ] : [],
      }] },
    ] });
    mkdirSync(".e2e/layout", { recursive: true });
    const capture = async (name: string) => {
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await page.screenshot({ path: ".e2e/layout/connector-groups-" + [width, style, scheme, name].join("-") + ".png" });
    };
    const categoryTab = page.getByRole("tablist", { name: "Connector category", exact: true }).getByRole("tab");
    const connectorTab = page.getByRole("tablist", { name: "Connector", exact: true }).getByRole("tab");
    const categoryList = page.getByRole("list", { name: "Connector categories", exact: true });
    const connectorList = page.getByRole("list", { name: "Connectors", exact: true });
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    const chooseKind = async (name: string) => {
      await button("Kind").click();
      await page.getByRole("list", { name: "Kind options", exact: true }).getByRole("button", { name, exact: true }).click();
    };
    const openApproval = async (name: string, url: string) => {
      await page.context().route(url, (route) => route.fulfill({ body: "Approval fixture" }));
      const popup = page.context().waitForEvent("page");
      await button(name).click();
      const approved = await popup;
      await approved.waitForURL(url);
      await approved.close();
    };

    yield* inBrowser("start with the connected package registry", async () => {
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
        const args = body?.args?.[0];
        let value: unknown;
        switch (body?.path?.replace(".js:", ":")) {
          case "sessions:renew": value = { username: "fixture-user", sessionExpiresAt: Date.now() + 60_000 }; break;
          case "accounts:me": value = { username: "fixture-user", createdAt: 0, passkeys: [] }; break;
          case "accounts:preferences": value = { appearance: "system", tabStyle: style }; break;
          case "organizations:list": value = [{ name: organization, codeRepositories: [] }]; break;
          case "organizations:connectorGroups":
            expect(args).toEqual({ name: organization, sessionToken });
            value = catalog();
            break;
          case "packageIndex:list":
            expect(args).toEqual({ kind: args.kind });
            value = publicIndex(args.kind, indexed);
            break;
          case "connections:start":
            expect(args).toEqual({ sessionToken, organizationName: organization, system: args.system, inputs: args.system === "digitalocean" ? { region: "nyc2" } : {} });
            if (args.system === "digitalocean") ++oauthStarted;
            if (args.system === "github") ++githubStarted;
            if (args.system === "npm") ++npmStarted;
            value = waiting(args.system);
            break;
          case "connections:poll":
            expect(args).toEqual({ sessionToken, organizationName: organization, system: args.system, requestId: `private-${args.system}` });
            if (args.system === "digitalocean" && oauthApproved) { oauthConnected = true; value = completed("compute:new"); }
            else if (args.system === "github" && githubApproved) { githubConnected = true; value = completed("fixture-connection"); }
            else value = waiting(args.system);
            break;
          default: return await route.abort();
        }
        await route.fulfill({ status: 200, headers, json: { status: "success", value, logLines: [] } });
      });
      await page.goto(origin + "/organizations");
      await button("Sign in").waitFor();
      await capture("signed-out");
      await page.evaluate((token) => sessionStorage.setItem("jive.session.token", token), sessionToken);
      await page.reload();
      await page.getByText(packageName, { exact: true }).waitFor();
      await page.getByText("fixture-npm · ✓ Connected", { exact: true }).waitFor();
      await capture("1-connected");
    });

    yield* inBrowser("open the indexed kind and connector fields, then start DigitalOcean", async () => {
      await categoryTab.click();
      expect(await categoryList.getByRole("button").allTextContents()).toEqual(["✓ Package registry", "+ Add connector"]);
      await capture("2-kind-dropdown");
      await categoryList.getByRole("button", { name: "+ Add connector", exact: true }).click();
      expect(await categoryTab.getAttribute("aria-label")).toBe("+ Add connector");
      expect(await connectorTab.count()).toBe(0);
      await button("Kind").click();
      const kinds = page.getByRole("list", { name: "Kind options" });
      expect(await kinds.getByRole("button").allTextContents()).toEqual(["Backend host", "Compute", "Domain host", "Git host", "Package registry", "Static site host", "Task board"]);
      await capture("3-add-kind");
      await kinds.getByRole("button", { name: "Backend host" }).click();
      await page.getByText("None yet", { exact: true }).waitFor();
      await capture("empty");
      await chooseKind("Compute");
      await button("Connect DigitalOcean").click();
      await page.getByText("Required", { exact: true }).waitFor();
      expect(oauthStarted).toBe(0);
      await button("Region").click();
      const regionChoices = page.getByRole("list", { name: "Region options" });
      expect(await regionChoices.getByRole("button").allTextContents()).toEqual(regions);
      await regionChoices.getByRole("button", { name: "nyc2", exact: true }).click();
      await capture("4-region");
      await button("Connect DigitalOcean").click();
      await button("Open DigitalOcean").waitFor();
      expect(await button("Copy code").count()).toBe(0);
      await capture("5a-oauth");
      await openApproval("Open DigitalOcean", approvalUrl);
      oauthApproved = true;
      await page.getByText("Your DigitalOcean team · ✓ Connected", { exact: true }).waitFor();
      expect(oauthStarted).toBe(1);
      expect(await categoryTab.getAttribute("aria-label")).toBe("Compute");
      expect(await connectorTab.getAttribute("aria-label")).toBe("DigitalOcean · Your DigitalOcean team");
      await capture("6-newly-connected");
      await connectorTab.click();
      await capture("7-connector-dropdown");
      await connectorList.getByRole("button", { name: "+ Add compute connector", exact: true }).click();
      expect(await button("Kind").innerText()).toContain("Compute");
      expect(await connectorTab.count()).toBe(0);
      await button("Cancel").click();
    });

    yield* inBrowser("keep a device code through a kind switch, and omit it for a complete approval link", async () => {
      await chooseGitHub(page);
      await button("Connect GitHub").click();
      await page.getByText(code, { exact: true }).waitFor();
      await capture("5b-device-code");
      await categoryTab.click();
      await categoryList.getByRole("button", { name: "Package registry", exact: true }).click();
      await page.getByText(packageName, { exact: true }).waitFor();
      await page.getByText(code, { exact: true }).waitFor({ state: "hidden" });
      await categoryTab.click();
      await categoryList.getByRole("button", { name: "+ Add connector", exact: true }).click();
      await page.getByText(code, { exact: true }).waitFor();
      expect(githubStarted).toBe(1);
      githubApproved = true;
      await page.getByText(repository, { exact: true }).waitFor();
      expect(await page.locator("body").innerText()).not.toContain("private-");
      await categoryTab.click();
      await categoryList.getByRole("button", { name: "Package registry", exact: true }).click();
      await connectorTab.click();
      await connectorList.getByRole("button", { name: "+ Add package registry connector", exact: true }).click();
      await button("Connect npm").click();
      await button("Open npm").waitFor();
      expect(npmStarted).toBe(1);
      expect(await button("Copy code").count()).toBe(0);
      await capture("npm-complete-link");
      await openApproval("Open npm", npmApprovalUrl);
      await button("Cancel").click();
      owner = false;
      await page.reload();
      await page.getByText(repository, { exact: true }).waitFor();
      await categoryTab.click();
      expect(await categoryList.getByRole("button", { name: "+ Add connector", exact: true }).count()).toBe(0);
      await categoryTab.click();
      expect(await button("Disconnect GitHub").count()).toBe(0);
    });
    expect(pageErrors).toEqual([]);
  })));
}, 45_000);
