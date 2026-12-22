import { convexSiteUrl, convexUrl } from "@jive-sh/server-client";
import { expect, test } from "bun:test";
import { Effect } from "effect";
import { mkdirSync } from "node:fs";
import type { Page } from "playwright";
import { inBrowser, openWebsiteInBrowser } from "./support/browser";
import { publicIndex } from "./support/connectorGroups";
import { serveWebsite } from "./support/website";

const organization = "jive-sh";
const sessionToken = "npm-trust-fixture";
const connectionId = "public:fixture-npm";
const loginUrl = "https://www.npmjs.com/login?next=/login/cli/3f1c2a9e-5b7d-4c8e-9a1f-2b3c4d5e6f70";
const secondFactorUrl = "https://www.npmjs.com/auth/cli/8d2e4f6a-1b3c-4d5e-8f7a-9b0c1d2e3f4a";
const expiredReason = "The npm sign-in link expired. Start again to get a new link.";
const firstReleaseUrl ="https://www.npmjs.com/login?next=/login/cli/5a6b7c8d-9e0f-4a1b-8c2d-3e4f5a6b7c8d";

/** The approval control must be a real anchor to the npm page, so its address can be copied into another browser profile. */
async function expectNpmLink(page: Page, url: string) {
  await page.getByLabel("npm address", { exact: true }).filter({ hasText: url }).waitFor();
  const link = page.getByRole("link", { name: "Open npm", exact: true });
  expect(await link.evaluate((element) => ({
    tag: element.tagName,
    href: element.getAttribute("href"),
    target: element.getAttribute("target"),
    rel: element.getAttribute("rel"),
  }))).toEqual({ tag: "A", href: url, target: "_blank", rel: "noopener noreferrer" });
  expect(await page.getByRole("button", { name: "Open npm", exact: true }).count()).toBe(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}

test.each([360, 412])("npm trusted publishing opens npm through a link at %p px", async (width) => {
  await Effect.runPromise(Effect.scoped(Effect.gen(function* () {
    const { origin } = yield* serveWebsite();
    const { page, pageErrors } = yield* openWebsiteInBrowser({
      origin, productionServerUrl: convexUrl, localServerUrl: origin, productionSiteUrl: convexSiteUrl, localSiteUrl: origin,
    });
    let trustStage: "login" | "second-factor" | "expired" | "done" = "login";
    let starts = 0;
    let firstReleaseCancelled = false;
    const offer = { provider: "package-registry", resourceType: "package", label: "Packages", description: "Packages", permissions: ["publish"] };
    const waiting = (url: string) => ({ status: "waiting", requestId: "trust-request", url, account: "fixture-npm", count: 2, pollAfterMs: 250 });
    mkdirSync(".e2e/layout", { recursive: true });
    const capture = (state: string) => page.screenshot({ path: `.e2e/layout/npm-trust-${width}-${state}.png` });
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    const opensInNewTab = async (url: string) => {
      const opened = page.context().waitForEvent("page");
      await page.getByRole("link", { name: "Open npm", exact: true }).click();
      const npm = await opened;
      await npm.waitForURL(url);
      await npm.close();
    };

    yield* inBrowser("serve the jive-sh npm connector fixtures", async () => {
      await page.setViewportSize({ width, height: width === 360 ? 640 : 915 });
      // Count script opens: the link must be the only way the page opens npm.
      await page.addInitScript(() => {
        const open = window.open.bind(window);
        Object.assign(window, { scriptOpens: 0 });
        window.open = (...args: Parameters<typeof window.open>) => {
          Object.assign(window, { scriptOpens: (window as unknown as { scriptOpens: number }).scriptOpens + 1 });
          return open(...args);
        };
      });
      await page.context().route("https://www.npmjs.com/**", (route) => route.fulfill({ body: "npm fixture" }));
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
          case "accounts:preferences": value = { appearance: "system", tabStyle: "flat" }; break;
          case "organizations:list": value = [{ name: organization, codeRepositories: [], convexServer: { hosting: "managed", url: convexUrl } }]; break;
          case "organizations:accessToken": value = { token: "fixture-org-access", expiresAt: Date.now() + 60_000 }; break;
          case "connectors:groups": value = { canConnect: true, categories: [{ kind: "package-registry", name: "Package registry", connectors: [{
            mount: "npm", system: "npm", name: "npm", connectHosts: ["app"], resourceTypes: ["package"], offers: [offer],
            connect: { inputs: [], steps: [{ kind: "device-code" }, { kind: "done" }] },
            connections: [{ connectionId, accountName: "fixture-npm", enabled: [offer], resources: [] }],
          }] }] }; break;
          case "packageIndex:list": value = publicIndex(args.kind); break;
          case "npmTrust:list": value = { [connectionId]: [
            { packageName: "jive-connector-npm", repository: "jive-sh/jive-connector-npm", workflowFile: "pipeline.yml", environment: "latest", verified: false },
            { packageName: "jive-connector-github", repository: "jive-sh/jive-connector-github", workflowFile: "pipeline.yml", environment: "latest", verified: false },
          ] }; break;
          case "npmTrust:firstRelease": value = { packageName: "jive-connector-cloudflare", verified: false }; break;
          case "npmTrust:start":
            expect(args).toEqual({ connectionId });
            starts++;
            if (trustStage === "expired") trustStage = "login";
            value = waiting(loginUrl);
            break;
          case "npmTrust:poll":
            value = trustStage === "login" ? waiting(loginUrl) : trustStage === "second-factor" ? waiting(secondFactorUrl)
              : trustStage === "expired" ? { status: "refused", reason: expiredReason } : { status: "done" };
            break;
          case "npmTrust:startFirstRelease": value = waiting(firstReleaseUrl); break;
          case "npmTrust:pollFirstRelease": value = firstReleaseCancelled ? { status: "done" } : waiting(firstReleaseUrl); break;
          case "npmTrust:cancelFirstRelease": firstReleaseCancelled = true; value = true; break;
          default: return await route.abort();
        }
        await route.fulfill({ status: 200, headers, json: { status: "success", value, logLines: [] } });
      });
      await page.goto(origin + "/organizations");
      await button("Sign in").waitFor();
      await page.evaluate((token) => sessionStorage.setItem("jive.session.token", token), sessionToken);
      await page.reload();
      await button("Open npm, Connected").click();
      await button("Set up trusted publishing (2)").waitFor();
    });

    yield* inBrowser("an ended npm sign-in keeps its panel, says why and starts again", async () => {
      await button("Set up trusted publishing (2)").click();
      await expectNpmLink(page, loginUrl);
      trustStage = "expired";
      await page.getByText(expiredReason, { exact: true }).waitFor();
      expect(await page.getByText("Approve on npm", { exact: true }).count()).toBe(1);
      expect(await page.getByRole("link", { name: "Open npm", exact: true }).count()).toBe(0);
      await capture("ended");
      await button("Start again").click();
      await expectNpmLink(page, loginUrl);
      expect(starts).toBe(2);
      trustStage = "expired";
      await page.getByText(expiredReason, { exact: true }).waitFor();
      await button("Close").click();
      await button("Set up trusted publishing (2)").waitFor();
      expect(await page.getByText(expiredReason, { exact: true }).count()).toBe(0);
    });

    yield* inBrowser("link npm's sign-in page, then its repeated two-factor page", async () => {
      trustStage = "login";
      await button("Set up trusted publishing (2)").click();
      await expectNpmLink(page, loginUrl);
      await capture("login");
      await opensInNewTab(loginUrl);
      trustStage = "second-factor";
      await expectNpmLink(page, secondFactorUrl);
      await capture("second-factor");
      await opensInNewTab(secondFactorUrl);
      trustStage = "done";
      await page.getByRole("link", { name: "Open npm", exact: true }).waitFor({ state: "detached" });
    });

    yield* inBrowser("link npm's page for the first release", async () => {
      await button("Set up first release").click();
      await expectNpmLink(page, firstReleaseUrl);
      await capture("first-release");
      await opensInNewTab(firstReleaseUrl);
      await button("Cancel").click();
      await page.getByRole("link", { name: "Open npm", exact: true }).waitFor({ state: "detached" });
      expect(await page.evaluate(() => (window as unknown as { scriptOpens: number }).scriptOpens)).toBe(0);
    });
    expect(pageErrors).toEqual([]);
  })));
}, 45_000);
