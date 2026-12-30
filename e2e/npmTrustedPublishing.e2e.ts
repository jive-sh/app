import { convexSiteUrl, convexUrl, type api } from "@jive-sh/server-client";
import { expect, test } from "bun:test";
import { Effect, Option } from "effect";
import { mkdirSync } from "node:fs";
import type { FunctionReturnType } from "../src/convex/functions";
import { deriveOrgSessionToken } from "../src/convex/orgSessionToken";
import { orAbsent } from "../src/testDoubles/absent";
import { inBrowser, openWebsiteInBrowser } from "./support/browser";
import { publicIndex } from "./support/connectorGroups";
import { playServers, UNREACHABLE } from "./support/playServers";
import { serveWebsite } from "./support/website";

const organization = "jive-sh";
const sessionToken = "npm-passkey-setup-fixture";
const connectionId = "public:fixture-npm";
const tfaSetupUrl = "https://www.npmjs.com/settings/fixture-npm/tfa";
const missingPasskeyReason = "No organization passkey found for www.npmjs.com yet.";

test.each([360, 412])(
  "connector passkey setup deep-link and read-only trusted publishing at %p px",
  async (width) => {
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
          let passkeyRegistered = false;
          let maybeVerifiedAt = Option.none<number>();
          let passkeyProviders: FunctionReturnType<typeof api.sessions.passkeyProviders> = [];
          const offer = { provider: "package-registry", resourceType: "package", label: "Packages", description: "Packages", permissions: ["publish"] };
          mkdirSync(".e2e/layout", { recursive: true });
          const capture = (state: string) => page.screenshot({ path: `.e2e/layout/connector-passkey-${width}-${state}.png` });
          const button = (name: string) => page.getByRole("button", { name, exact: true });

          yield* inBrowser("serve connector passkey setup and read-only trusted publishing fixtures", async () => {
            await page.setViewportSize({ width, height: width === 360 ? 640 : 915 });
            await page.addInitScript(() => {
              const opened: Array<string> = [];
              Object.assign(window, { scriptOpens: opened });
              window.open = new Proxy(window.open, {
                apply: (open, self, args: ReadonlyArray<unknown>) => {
                  opened.push(String(args));
                  return Reflect.apply(open, self, args);
                },
              });
            });
            await page.context().route("https://www.npmjs.com/**", (route) => route.fulfill({ body: "2fa settings fixture" }));
            await playServers(page, {
              origin,
              answer: async ({ name: called, args }) => {
                let value: unknown;
                switch (called) {
                  case "sessions:renew":
                    value = { username: "fixture-user", sessionExpiresAt: Date.now() + 60_000 };
                    break;
                  case "sessions:passkeyProviders":
                    value = passkeyProviders;
                    break;
                  case "accounts:me":
                    value = { username: "fixture-user", createdAt: 0, passkeys: [] };
                    break;
                  case "accounts:preferences":
                    value = { appearance: "system", tabStyle: "flat" };
                    break;
                  case "organizations:list":
                    value = [{ name: organization, codeRepositories: [], convexServer: { hosting: "managed", url: convexUrl } }];
                    break;
                  case "connectors:groups":
                    value = {
                      canConnect: true,
                      categories: [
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
                              connect: { inputs: [], steps: [{ kind: "device-code" }, { kind: "done" }] },
                              connections: [
                                {
                                  connectionId,
                                  accountName: "fixture-npm",
                                  enabled: [offer],
                                  resources: [],
                                  passkeySetup: {
                                    rpId: "www.npmjs.com",
                                    tfaSetupUrl,
                                    instructions: "Click Add Security Key and choose Jive (jive-sh)",
                                    signerConfigured: true,
                                    verified: Option.isSome(maybeVerifiedAt),
                                    verifiedAt: orAbsent(maybeVerifiedAt),
                                  },
                                },
                              ],
                            },
                          ],
                        },
                      ],
                    };
                    break;
                  case "connectors:markPasskeyVerified":
                    expect(args).toEqual({ connectionId, sessionToken: deriveOrgSessionToken(sessionToken, organization) });
                    if (!passkeyRegistered) {
                      value = { status: "refused", reason: missingPasskeyReason };
                    } else {
                      const verifiedAt = Date.now();
                      maybeVerifiedAt = Option.some(verifiedAt);
                      value = { status: "verified", connectionId, account: "fixture-npm", passkeyId: "pk_1", verifiedAt };
                    }
                    break;
                  case "packageIndex:list":
                    value = publicIndex(args.kind);
                    break;
                  case "npmTrust:list":
                    value = {
                      [connectionId]: [
                        {
                          packageName: "jive-connector-npm",
                          repository: "jive-sh/jive-connector-npm",
                          workflowFile: "pipeline.yml",
                          environment: "latest",
                          verified: true,
                        },
                        {
                          packageName: "jive-connector-github",
                          repository: "jive-sh/jive-connector-github",
                          workflowFile: "pipeline.yml",
                          environment: "latest",
                          verified: false,
                        },
                      ],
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
            await page.evaluate((token) => sessionStorage.setItem("jive.session.token", token), sessionToken);
            await page.reload();
            await button("Open npm fixture-npm, Setup incomplete").click();
            await button("I've added the key").waitFor();
          });

          yield* inBrowser(
            "reactively hard-blocks Step 2 behind Step 1 at 0 ready devices, unlocks automatically at ≥1 device, then verifies refusal and verified state",
            async () => {
              // Step 1 hard-blocks Step 2 and Step 3 with no manual bypass while 0 devices report passkeyProviderEnabled.
              expect(await page.getByText("1. Enable Jive as a passkey provider", { exact: true }).count()).toBe(1);
              await page.getByText("Required first", { exact: true }).waitFor();
              expect(await button("I've enabled it").count()).toBe(0);
              expect(await page.getByRole("link", { name: "Open npm 2FA settings", exact: true }).count()).toBe(0);
              expect(await button("Open npm 2FA settings").isDisabled()).toBe(true);
              expect(await button("I've added the key").isDisabled()).toBe(true);
              await capture("step1-blocked");

              // Once a signed-in native device enables Jive as a passkey provider, Step 1 unlocks automatically without a click.
              passkeyProviders = [
                {
                  sessionId: "sess-android",
                  name: "Pixel 9",
                  osName: "Android",
                  kind: "phone",
                  thisDevice: false,
                  thisSession: false,
                  passkeyProviderEnabled: true,
                  passkeyProviderUpdatedAt: Date.now(),
                },
              ];
              await page.evaluate(() => window.dispatchEvent(new Event("focus")));
              await page.getByText("✓ Enabled", { exact: true }).waitFor();
              await page.getByText("Passkey provider ready on Pixel 9", { exact: true }).waitFor();
              expect(await page.getByText(/Use a phone or tablet/).count()).toBe(1);

              const link = page.getByRole("link", { name: "Open npm 2FA settings", exact: true });
              expect(
                await link.evaluate((element) => {
                  const { attribute } = window.inPage;
                  return { tag: element.tagName, href: attribute(element, "href"), target: attribute(element, "target"), rel: attribute(element, "rel") };
                }),
              ).toEqual({ tag: "A", href: tfaSetupUrl, target: "_blank", rel: "noopener noreferrer" });
              expect(await page.getByText("Approve on npm", { exact: true }).count()).toBe(0);
              expect(await page.getByRole("button", { name: /Set up trusted publishing/ }).count()).toBe(0);
              expect(await page.getByRole("button", { name: "Set up first release", exact: true }).count()).toBe(0);
              expect(await page.getByText("jive-connector-npm", { exact: true }).count()).toBe(1);
              expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
              await capture("setup");

              const opened = page.context().waitForEvent("page");
              await link.click();
              const targetPage = await opened;
              await targetPage.waitForURL(tfaSetupUrl);
              await targetPage.close();
              expect(await page.evaluate((): unknown => Reflect.get(window, "scriptOpens"))).toEqual([]);

              await button("I've added the key").click();
              await page
                .getByText(
                  `Couldn’t verify the passkey. ${missingPasskeyReason} Add the passkey in the 2FA settings above, then tap “I've added the key” again.`,
                  { exact: true },
                )
                .waitFor();
              await capture("refused");

              passkeyRegistered = true;
              await button("I've added the key").click();
              await page.getByText("✓ Setup complete", { exact: true }).waitFor();
              await button("Setup complete").click();
              await page.getByRole("button", { name: /^Add the passkey, Done/ }).click();
              await page.getByText("Passkey registered. Automated 2FA ready", { exact: true }).waitFor();
              expect(await button("I've added the key").count()).toBe(0);
              await capture("verified");
            },
          );

          expect(pageErrors).toEqual([]);
        }),
      ),
    );
  },
  45_000,
);
