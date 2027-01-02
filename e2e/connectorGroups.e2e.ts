import { convexSiteUrl, convexUrl } from "@jive-sh/server-client";
import { expect, test } from "bun:test";
import { Effect } from "effect";
import { mkdirSync } from "node:fs";
import { deriveOrgSessionToken } from "../src/convex/orgSessionToken";
import { inBrowser, openWebsiteInBrowser } from "./support/browser";
import { accountReaching, chooseGitHub, fixtureGitHubGroup, publicIndex } from "./support/connectorGroups";
import { playServers, UNREACHABLE } from "./support/playServers";
import { serveWebsite } from "./support/website";

const organization = "fixture-org";
const sessionToken = "connector-groups-fixture";
const repository = "fixture-owner/one-repository";
const packageName = "@fixture/published-package";
const npmApprovalUrl = "https://example.com/npm/complete-approval";
const matrix = [360, 412].flatMap((width) =>
  (["flat", "boxed"] as const).flatMap((style) => (["light", "dark"] as const).map((scheme) => ({ width, style, scheme }))),
);

test.each(matrix)(
  "Connector form at $width px in $scheme with $style tabs",
  async ({ width, style, scheme }) => {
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
          let owner = true;
          let approved = false;
          let started = 0;
          const offer = { provider: "package-registry", resourceType: "package", label: "Packages", description: "Packages", permissions: ["publish"] };
          const catalog = () => ({
            canConnect: owner,
            categories: [
              ...fixtureGitHubGroup({ maybeConnected: accountReaching(repository), owner }).categories,
              {
                kind: "package-registry",
                name: "Package registry",
                connectors: [
                  {
                    mount: "npm",
                    system: "npm",
                    name: "npm",
                    connectHosts: ["app"],
                    resourceTypes: ["package"],
                    offers: [offer],
                    connect: {
                      inputs: [{ name: "registry", input: { _tag: "Choice", options: ["Public", "Private"] } }],
                      steps: [{ kind: "device-code" }, { kind: "done" }],
                    },
                    connections: [
                      {
                        connectionId: "fixture-npm-id",
                        accountName: "fixture-npm",
                        enabled: [offer],
                        resources: [{ type: "package", id: "fixture-package", name: packageName }],
                      },
                    ],
                  },
                ],
              },
              {
                kind: "compute",
                name: "Compute",
                connectors: [
                  {
                    mount: "digitalocean",
                    system: "digitalocean",
                    name: "DigitalOcean",
                    connectHosts: ["app"],
                    resourceTypes: ["worker"],
                    offers: [{ ...offer, provider: "compute", resourceType: "worker", label: "Workers" }],
                    connect: { inputs: [], steps: [{ kind: "oauth-pkce" }, { kind: "done" }] },
                    connections: [
                      { connectionId: "compute:older", accountName: "A different team", resources: [] },
                      { connectionId: "compute:current", accountName: "Your DigitalOcean team", resources: [] },
                    ],
                  },
                ],
              },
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
            await playServers(page, {
              origin,
              answer: async ({ name: called, args }) => {
                let value: unknown;
                switch (called) {
                  case "sessions:renew":
                    value = { username: "fixture-user", sessionExpiresAt: Date.now() + 60_000 };
                    break;
                  case "accounts:me":
                    value = { username: "fixture-user", createdAt: 0, passkeys: [] };
                    break;
                  case "accounts:preferences":
                    value = { appearance: "system", tabStyle: style };
                    break;
                  case "organizations:list":
                    value = [{ name: organization, codeRepositories: [], convexServer: { hosting: "managed", url: convexUrl } }];
                    break;
                  case "connectors:groups":
                    value = catalog();
                    break;
                  case "packageIndex:list":
                    value = publicIndex(args["kind"]);
                    break;
                  case "connectors:request":
                    value = { warning: "Can access the selected resources." };
                    break;
                  case "connectors:startSignIn":
                    expect(owner).toBe(true);
                    expect(args).toEqual({
                      mount: "npm",
                      inputs: { registry: "Private" },
                      requested: [{ provider: "package-registry", resourceType: "package" }],
                      sessionToken: deriveOrgSessionToken(sessionToken, organization),
                    });
                    ++started;
                    value = {
                      status: "waiting",
                      requestId: "private-npm-request",
                      step: {
                        kind: "device-code",
                        userCode: "",
                        verificationUrl: "https://example.com/approval",
                        verificationUrlComplete: npmApprovalUrl,
                        expiresAt: Date.now() + 60_000,
                        pollAfterMs: 250,
                      },
                    };
                    break;
                  case "connectors:pollSignIn":
                    value = approved
                      ? { status: "completed", step: { kind: "done", connectionId: "fixture-npm-id" } }
                      : {
                          status: "waiting",
                          requestId: "private-npm-request",
                          step: {
                            kind: "device-code",
                            userCode: "",
                            verificationUrl: "https://example.com/approval",
                            verificationUrlComplete: npmApprovalUrl,
                            expiresAt: Date.now() + 60_000,
                            pollAfterMs: 250,
                          },
                        };
                    break;
                  default:
                    return UNREACHABLE;
                }
                return value;
              },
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
            expect(await box("Packages").count()).toBe(0);
            await button("Edit").click();
            expect(await page.getByText(packageName, { exact: true }).count()).toBe(0);
            expect(await box("Packages").isChecked()).toBe(true);
            await button("Continue").click();
            await button("Save & reconnect").click();
            await page
              .getByText("Couldn’t start npm sign-in. One or more required fields are missing. Fill in every required field and try again.", { exact: true })
              .waitFor();
            expect(started).toBe(0);
            await button("Registry").click();
            await page.getByRole("list", { name: "Registry options" }).getByRole("button", { name: "Private", exact: true }).click();
            await capture("declared-input");
            await button("Save & reconnect").click();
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
            await button("Edit").waitFor();
            expect(started).toBe(1);
            await page.getByRole("link", { name: "Back to npm", exact: true }).click();
            await back();
          });

          yield* inBrowser("handle several connected accounts and offer the declared redirect", async () => {
            await button("Open DigitalOcean").click();
            await page.getByRole("button", { name: "A different team, Connected", exact: true }).waitFor();
            const account = page.getByRole("button", { name: "Your DigitalOcean team, Connected", exact: true });
            await account.click();
            await page.getByText("OAuth redirect", { exact: true }).waitFor();
            await button("Edit").click();
            await button("Save & reconnect").waitFor();
            await capture("accounts");
            await page.getByRole("link", { name: "Back to DigitalOcean", exact: true }).click();
            await back();
            owner = false;
            await page.reload();
            await chooseGitHub(page);
            await page.getByText(repository, { exact: true }).waitFor();
            await page.getByRole("button", { name: "fixture-account, Connected", exact: true }).click();
            expect(await box("Repositories").count()).toBe(0);
            expect(await button("Edit").count()).toBe(0);
            expect(await button("Disconnect GitHub").count()).toBe(0);
            await capture("member");
          });
          expect(pageErrors).toEqual([]);
        }),
      ),
    );
  },
  45_000,
);
