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
const npmApprovalUrl = "https://example.com/npm/complete-approval";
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
    let approved = false;
    let started = 0;
    const offer = { provider: "package-registry", resourceType: "package", label: "Packages", description: "Packages", permissions: ["publish"] };
    const catalog = () => ({
      canConnect: owner,
      categories: [
        ...fixtureGitHubGroup({ connected: true, owner, repositories: [repository] }).categories,
        { kind: "package-registry", name: "Package registry", connectors: [{
          mount: "npm", system: "npm", name: "npm", connectHosts: ["app"], resourceTypes: ["package"], offers: [offer],
          connect: { inputs: [{ name: "registry", input: { _tag: "Choice", options: ["Public", "Private"] } }], steps: [{ kind: "device-code" }, { kind: "done" }] },
          connections: [{ connectionId: "fixture-npm-id", accountName: "fixture-npm", enabled: [offer], resources: [{ type: "package", id: "fixture-package", name: packageName }] }],
        }] },
        { kind: "compute", name: "Compute", connectors: [{
          mount: "digitalocean", system: "digitalocean", name: "DigitalOcean", connectHosts: ["app"], resourceTypes: ["worker"],
          offers: [{ ...offer, provider: "compute", resourceType: "worker", label: "Workers" }],
          connect: { inputs: [], steps: [{ kind: "oauth-pkce" }, { kind: "done" }] },
          connections: [
            { connectionId: "compute:older", accountName: "A different team", resources: [] },
            { connectionId: "compute:current", accountName: "Your DigitalOcean team", resources: [] },
          ],
        }] },
      ],
    });
    mkdirSync(".e2e/layout", { recursive: true });
    const capture = async (state: string) => {
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await page.screenshot({ path: ".e2e/layout/connector-groups-" + [width, style, scheme, state].join("-") + ".png" });
    };
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    const box = (name: string) => page.getByRole("checkbox", { name, exact: true });
    const back = () => page.getByRole("link", { name: "Back to Connectors", exact: true }).click();

    yield* inBrowser("serve the organization connector fixtures", async () => {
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
          case "organizations:list": value = [{ name: organization, codeRepositories: [], convexServer: { hosting: "managed", url: convexUrl } }]; break;
          case "organizations:accessToken": value = { token: "fixture-org-access", expiresAt: Date.now() + 60_000 }; break;
          case "connectors:groups": value = catalog(); break;
          case "packageIndex:list": value = publicIndex(args.kind); break;
          case "connectors:request": value = { warning: "Can access the selected resources." }; break;
          case "connectors:startSignIn":
            expect(owner).toBe(true);
            expect(args).toEqual({ mount: "npm", inputs: { registry: "Private" }, requested: [{ provider: "package-registry", resourceType: "package" }] });
            ++started;
            value = { status: "waiting", requestId: "private-npm-request", step: {
              kind: "device-code", userCode: "", verificationUrl: "https://example.com/approval", verificationUrlComplete: npmApprovalUrl,
              expiresAt: Date.now() + 60_000, pollAfterMs: 250,
            } };
            break;
          case "connectors:pollSignIn":
            value = approved ? { status: "completed", step: { kind: "done", connectionId: "fixture-npm-id" } }
              : { status: "waiting", requestId: "private-npm-request", step: {
                kind: "device-code", userCode: "", verificationUrl: "https://example.com/approval", verificationUrlComplete: npmApprovalUrl,
                expiresAt: Date.now() + 60_000, pollAfterMs: 250,
              } };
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
      await button("Open npm fixture-npm, Connected").click();
      await page.getByText(packageName, { exact: true }).waitFor();
      await capture("connected");
    });

    yield* inBrowser("require declared inputs and open a complete device link without a copy code", async () => {
      await box("Packages").click();
      await button("Create new token").click();
      await button("Connect npm").click();
      await page.getByText("Required", { exact: true }).waitFor();
      expect(started).toBe(0);
      await button("Registry").click();
      await page.getByRole("list", { name: "Registry options" }).getByRole("button", { name: "Private", exact: true }).click();
      await capture("declared-input");
      await button("Connect npm").click();
      await button("Open npm").waitFor();
      expect(await button("Copy code").count()).toBe(0);
      expect(await page.getByText("private-npm-request").count()).toBe(0);
      await page.context().route(npmApprovalUrl, (route) => route.fulfill({ body: "Approval fixture" }));
      const popup = page.context().waitForEvent("page");
      await button("Open npm").click();
      const approvedPage = await popup;
      await approvedPage.waitForURL(npmApprovalUrl);
      await approvedPage.close();
      approved = true;
      await button("Open npm").waitFor({ state: "detached" });
      expect(started).toBe(1);
      await back();
    });

    yield* inBrowser("handle several connected accounts and keep the unsupported redirect unavailable", async () => {
      await button("Open DigitalOcean A different team, Connected").click();
      const account = page.getByRole("radio", { name: "Your DigitalOcean team, Connected", exact: true });
      await account.click();
      expect(await account.getAttribute("aria-checked")).toBe("true");
      await box("Workers").click();
      await page.getByText("Sign-in unavailable", { exact: true }).waitFor();
      expect(await button("Create new token").count()).toBe(0);
      await capture("accounts");
      await back();
      owner = false;
      await page.reload();
      await chooseGitHub(page);
      await page.getByText(repository, { exact: true }).waitFor();
      expect(await box("Repositories").isDisabled()).toBe(true);
      expect(await button("Disconnect GitHub").count()).toBe(0);
      await capture("member");
    });
    expect(pageErrors).toEqual([]);
  })));
}, 45_000);
