import { convexSiteUrl, convexUrl } from "@jive-sh/server-client";
import { expect, test } from "bun:test";
import { Effect, Option } from "effect";
import { mkdirSync } from "node:fs";
import { inBrowser, openWebsiteInBrowser } from "./support/browser";
import { playServers, UNREACHABLE } from "./support/playServers";
import { serveWebsite } from "./support/website";
import { textArg } from "./support/postedCall";
import { deriveOrgSessionToken } from "../src/convex/orgSessionToken";
import { ABSENT } from "../src/testDoubles/absent";

/** The Connectors list with several accounts in each status, and what an owner does from there. Every name is invented. */
const organization = "fixture-org";
const sessionToken = "connector-accounts-fixture";
const connected = { _tag: "Connected" };
const deviceCode = { inputs: [], steps: [{ kind: "device-code" }, { kind: "done" }] };
const githubOptions = [
  { ...deviceCode, id: "personal-account", label: "Personal account", description: "Use a personal account." },
  {
    ...deviceCode,
    id: "jive-app",
    label: "Jive GitHub App",
    description: "Choose an organization.",
    inputs: [{ name: "organization", input: { _tag: "FreeText" } }],
  },
];
const offer = (provider: string, resourceType: string, label: string) => ({ provider, resourceType, label, description: label, permissions: ["read"] });
const packages = offer("package-registry", "package", "Packages");
const passkeyStep = {
  _tag: "OrganizationPasskey",
  step: "passkey",
  rpId: "www.npmjs.com",
  instructions: "Click Add Security Key and choose Jive (fixture-org)",
  url: "https://www.npmjs.com/settings/fixture-npm-bot/tfa",
  signerConfigured: true,
};
const connector = (input: {
  readonly mount: string;
  readonly name: string;
  readonly offers: ReadonlyArray<object>;
  readonly connections: ReadonlyArray<object>;
}) => ({ system: input.mount, connectHosts: ["app"], connect: deviceCode, resourceTypes: [], ...input });

test.each([
  { name: "phone", width: 412, height: 915 },
  { name: "desktop", width: 1280, height: 900 },
])(
  "each connector lists its accounts and their statuses on a $name",
  async ({ width, height }) => {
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
          let jiraStatus: object = { _tag: "SignInExpired" };
          let cloudflareStatus: object = { _tag: "SignInExpired" };
          let maybeCompletedAt = Option.none<number>();
          let keyAdded = false;
          const completions: Array<unknown> = [];
          const catalog = () => ({
            canConnect: true,
            categories: [
              {
                kind: "git-host",
                name: "Git host",
                connectors: [
                  {
                    ...connector({
                      mount: "github",
                      name: "GitHub",
                      offers: [offer("git-host", "repository", "Repositories")],
                      connections: [
                        {
                          connectionId: "github:1",
                          method: "personal-account",
                          accountName: "fixture-owner",
                          resources: ABSENT,
                          enabled: [],
                          status: { _tag: "SetupIncomplete", missing: ["sshKey"] },
                          setup: [
                            {
                              _tag: "OrganizationSshKey",
                              step: "sshKey",
                              keyTitle: "Jive - fixture-org",
                              instructions: "Add the organization key.",
                              url: "https://github.com/settings/ssh/new",
                            },
                          ],
                        },
                        {
                          connectionId: "github:2",
                          method: "jive-app",
                          accountName: "fixture-release-bot",
                          resources: ABSENT,
                          enabled: [],
                          status: { _tag: "SignInExpired" },
                        },
                      ],
                    }),
                    connect: ABSENT,
                    connectOptions: githubOptions,
                  },
                  connector({
                    mount: "npm",
                    name: "npm",
                    offers: [packages],
                    connections: [
                      {
                        connectionId: "npm:1",
                        accountName: "fixture-npm-bot",
                        resources: ABSENT,
                        enabled: [packages],
                        status: Option.isNone(maybeCompletedAt) ? { _tag: "SetupIncomplete", missing: ["passkey"] } : connected,
                        setup: [{ ...passkeyStep, ...Option.match(maybeCompletedAt, { onNone: () => ({}), onSome: (completedAt) => ({ completedAt }) }) }],
                      },
                    ],
                  }),
                  connector({
                    mount: "cloudflare",
                    name: "Cloudflare",
                    offers: [offer("domain-host", "zone", "Zones")],
                    connections: [
                      {
                        connectionId: "cloudflare:1",
                        accountName: "Fixture Domains",
                        resources: ABSENT,
                        enabled: [offer("domain-host", "zone", "Zones")],
                        status: cloudflareStatus,
                      },
                    ],
                  }),
                  connector({
                    mount: "jira",
                    name: "Jira",
                    offers: [],
                    connections: [
                      { connectionId: "jira:1", accountName: "Fixture Person at fixture.example", resources: ABSENT, enabled: [], status: jiraStatus },
                    ],
                  }),
                  connector({ mount: "digitalocean", name: "DigitalOcean", offers: [offer("compute", "worker", "Workers")], connections: [] }),
                ],
              },
            ],
          });
          mkdirSync(".e2e/layout", { recursive: true });
          const capture = async (state: string) => {
            expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
            await page.screenshot({ path: `.e2e/layout/connector-accounts-${width}-${state}.png` });
          };
          const button = (name: string) => page.getByRole("button", { name, exact: true });
          const back = () => page.getByRole("link", { name: "Back to Connectors", exact: true }).click();
          const rows = () =>
            page.getByRole("button", { name: /^Open / }).evaluateAll((found) => found.map((row) => window.inPage.attribute(row, "aria-label")));

          yield* inBrowser("serve the connectors", async () => {
            await page.setViewportSize({ width, height });
            await playServers(page, {
              origin,
              answer: async ({ name: called, args }) => {
                let value: unknown;
                switch (called) {
                  case "sessions:renew":
                    value = { username: "fixture-user", sessionExpiresAt: Date.now() + 60_000 };
                    break;
                  case "sessions:passkeyProviders":
                    value = [{ sessionId: "phone", name: "Fixture phone", thisDevice: false, thisSession: false, passkeyProviderEnabled: true }];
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
                    value = catalog();
                    break;
                  case "connectors:request":
                    value = { warning: "Can edit zones." };
                    break;
                  case "connectors:completeSetupStep":
                    completions.push(args);
                    if (keyAdded) maybeCompletedAt = Option.some(Date.now());
                    value = keyAdded
                      ? { status: "completed" }
                      : { status: "refused", reason: "npm didn't accept the key: npm asked for a different security key" };
                    break;
                  case "connectors:startSignIn":
                    value = {
                      status: "waiting",
                      requestId: "request",
                      step: {
                        kind: "device-code",
                        userCode: "FIXT-1111",
                        verificationUrl: "https://example.com/approval",
                        expiresAt: Date.now() + 60_000,
                        pollAfterMs: 250,
                      },
                    };
                    expect(["jira", "cloudflare"]).toContain(textArg({ args }, "mount"));
                    if (args["mount"] === "jira") jiraStatus = connected;
                    else cloudflareStatus = connected;
                    break;
                  case "connectors:pollSignIn":
                    value = { status: "completed", step: { kind: "done", connectionId: textArg({ args }, "mount") + ":1" } };
                    break;
                  case "packageIndex:list":
                    value =
                      args["kind"] === "connector"
                        ? [{ name: "jive-connector-maple", kind: "connector", firstSeenAt: 0, npmUrl: "https://www.npmjs.com/package/jive-connector-maple" }]
                        : [];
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
            await button("Open GitHub").waitFor();
          });

          yield* inBrowser("list each account under its connector", async () => {
            expect(await rows()).toEqual([
              "Open Cloudflare",
              "Open Cloudflare Fixture Domains, Sign-in expired",
              "Open DigitalOcean, Not connected",
              "Open GitHub",
              "Open GitHub fixture-owner, Setup incomplete",
              "Open GitHub fixture-release-bot, Sign-in expired",
              "Open Jira",
              "Open Jira Fixture Person at fixture.example, Sign-in expired",
              "Open maple, Not installed",
              "Open npm",
              "Open npm fixture-npm-bot, Setup incomplete",
            ]);
            await button("Open GitHub fixture-owner, Setup incomplete").getByText("· Personal account", { exact: true }).waitFor();
            await button("Open GitHub fixture-release-bot, Sign-in expired").getByText("· Jive GitHub App", { exact: true }).waitFor();
            await capture("list");
          });

          yield* inBrowser("open the connector detail view with several accounts and navigate via breadcrumb", async () => {
            await button("Open GitHub").click();
            await page.getByRole("button", { name: "fixture-owner, Setup incomplete", exact: true }).waitFor();
            await page.getByRole("button", { name: "fixture-release-bot, Sign-in expired", exact: true }).waitFor();
            await page.getByText("⚠ Sign-in expired", { exact: true }).waitFor();
            await button("+ Add connection").waitFor();
            await button("fixture-owner, Setup incomplete").getByText("Personal account", { exact: true }).waitFor();
            await button("fixture-release-bot, Sign-in expired").getByText("Jive GitHub App", { exact: true }).waitFor();
            expect(await page.getByText("Add the SSH key", { exact: true }).count()).toBe(0);
            expect(await page.getByText("Unavailable", { exact: true }).count()).toBe(0);
            await capture("several-accounts");
            await button("fixture-owner, Setup incomplete").click();
            await page.getByRole("link", { name: "Back to GitHub", exact: true }).waitFor();
            expect(await page.getByRole("link", { name: "Back to Connectors", exact: true }).count()).toBe(0);
            await button("Finish setup").waitFor();
            expect(await button("Edit").count()).toBe(0);
            await page.getByText("Personal account", { exact: true }).waitFor();
            await button("Finish setup").click();
            await page.getByRole("link", { name: "Back to fixture-owner", exact: true }).waitFor();
            expect(await page.getByRole("link", { name: "Back to Connectors", exact: true }).count()).toBe(0);
            await page.getByText("Add SSH keys", { exact: true }).waitFor();
            await button("Verify SSH keys").waitFor();
            await page.getByRole("link", { name: "Back to GitHub", exact: true }).click();
            await page.getByRole("button", { name: "fixture-release-bot, Sign-in expired", exact: true }).click();
            await page.getByRole("link", { name: "Back to GitHub", exact: true }).waitFor();
            expect(await page.getByRole("link", { name: "Back to Connectors", exact: true }).count()).toBe(0);
            await page.getByText("Jive GitHub App", { exact: true }).waitFor();
            expect(await button("Connection type").count()).toBe(0);
            await page.getByText("⚠ Sign-in expired", { exact: true }).waitFor();
            await page.getByRole("link", { name: "Back to GitHub", exact: true }).click();
            await button("+ Add connection").waitFor();
            await back();
          });

          yield* inBrowser("sign in again to an expired account, with and without resources to choose", async () => {
            await button("Open Cloudflare Fixture Domains, Sign-in expired").click();
            await page.getByText("⚠ Sign-in expired", { exact: true }).waitFor();
            await capture("expired-account");
            expect(await page.getByRole("checkbox").count()).toBe(0);
            await button("Edit").click();
            await page.getByRole("link", { name: "Back to Cloudflare", exact: true }).waitFor();
            await page.getByRole("link", { name: "Back to Fixture Domains", exact: true }).waitFor();
            expect(await page.getByRole("link", { name: "Back to Connectors", exact: true }).count()).toBe(0);
            await capture("edit-expired-account");
            expect(await page.getByRole("checkbox", { name: "Zones", exact: true }).isChecked()).toBe(true);
            await button("Save & reconnect").click();
            await button("Edit").waitFor();
            expect(await page.getByText("⚠ Sign-in expired", { exact: true }).count()).toBe(0);
            await page.getByRole("link", { name: "Back to Cloudflare", exact: true }).click();
            await back();
            await button("Open Jira Fixture Person at fixture.example, Sign-in expired").click();
            await button("Edit").click();
            await button("Save & reconnect").click();
            await button("Edit").waitFor();
            expect(await page.getByText("⚠ Sign-in expired", { exact: true }).count()).toBe(0);
            await page.getByRole("link", { name: "Back to Jira", exact: true }).click();
            await back();
          });

          yield* inBrowser("complete npm's step only once npm accepts the key", async () => {
            await button("Open npm").click();
            await button("fixture-npm-bot, Setup incomplete").waitFor();
            expect(await page.getByText("Add passkey in npm 2FA settings", { exact: true }).count()).toBe(0);
            await button("fixture-npm-bot, Setup incomplete").click();
            await page.getByText("⚠ Setup incomplete (4 of 7)", { exact: true }).waitFor();
            await button("Finish setup").waitFor();
            expect(await button("Edit").count()).toBe(0);
            await button("Finish setup").click();
            await page.getByText("Add passkey in npm 2FA settings", { exact: true }).waitFor();
            await page.context().route("https://www.npmjs.com/**", (route) => route.fulfill({ body: "2fa settings fixture" }));
            const popup = page.context().waitForEvent("page");
            await page.getByRole("link", { name: "Open npm 2FA settings", exact: true }).click();
            const tfaPage = await popup;
            await tfaPage.close();
            await button("I've added the key").click();
            await page
              .getByText(
                "Couldn’t verify the passkey. npm didn't accept the key: npm asked for a different security key. Add the passkey in the 2FA settings above, then tap “I've added the key” again.",
                { exact: true },
              )
              .waitFor();
            await capture("setup-refused");
            keyAdded = true;
            await button("I've added the key").click();
            await button("Edit").waitFor();
            expect(await button("Finish setup").count()).toBe(0);
            const orgSessionToken = deriveOrgSessionToken(sessionToken, organization);
            expect(completions).toEqual([
              { connectionId: "npm:1", step: "passkey", sessionToken: orgSessionToken },
              { connectionId: "npm:1", step: "passkey", sessionToken: orgSessionToken },
            ]);
            await page.getByRole("link", { name: "Back to npm", exact: true }).click();
            await back();
            await button("Open npm fixture-npm-bot, Connected").waitFor();
          });
          expect(pageErrors).toEqual([]);
        }),
      ),
    );
  },
  60_000,
);
