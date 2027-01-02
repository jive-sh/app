import { convexSiteUrl, convexUrl } from "@jive-sh/server-client";
import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { makeFunctionReference } from "convex/server";
import { ConvexHttpClient } from "convex/browser";
import { Effect, Option } from "effect";
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { deriveOrgSessionToken } from "../src/convex/orgSessionToken";
import { ORGANIZATION_DEPENDENCY_ADD_ENABLED } from "../src/organizationDependencyAdd";
import { inBrowser, openWebsiteInBrowser } from "./support/browser";
import { isAnonymous, readDeployment } from "./support/localDeployment";
import { localConvexEnvironment } from "./support/process";
import { serveWebsite } from "./support/website";
import { playServers, UNREACHABLE } from "./support/playServers";
import { boxOf, getAttribute } from "./support/read";

/**
 * The Connectors tab signs in to an anonymous Convex backend with a synced organization session.
 * Fixtures answer Jive's other calls. Each connector's page offers its resource types as checkboxes, and a sign-in asks for exactly the checked ones.
 */

const SERVER_DIR = resolve(import.meta.dir, "../test/fixtures/connectorServer");
const TIMEOUT = 5 * 60 * 1000;
const organization = "fixture-org";
const sessionToken = "connector-sign-in-fixture";
const reset = makeFunctionReference<"mutation", Record<string, never>, unknown>("connectors:reset");
const syncSession = makeFunctionReference<"mutation", { sessionToken: string; role: "owner" | "member" }, unknown>("connectors:syncSession");
const publish = makeFunctionReference<"mutation", { deployed: boolean } | { deployed: boolean; installBlocked: string }, unknown>("dependencies:publish");
const lockBlocked = "This organization’s lockfile requires lockfile preparation.";
/** Connector packages by account type, and two by provider kind and system, the layout before jive-abstract-connector 0.10.0, which the tab doesn't offer. */
const indexedConnectors = [
  "jive-connector-cloudflare",
  "jive-connector-digitalocean",
  "jive-connector-github",
  "jive-connector-jira",
  "jive-connector-git-host-github",
  "jive-connector-task-board-jira",
  "jive-connector-observability-datadog",
];
const indexedResourceProviders = ["jive-resource-provider-observability"];
const indexedAbstracts = [
  "jive-abstract-connector",
  "jive-abstract-connector-git-host",
  "jive-abstract-resource-provider-git-host",
  "jive-abstract-resource-provider-task-board",
  "jive-abstract-resource-provider-domain-host",
];
const jira = "jive-connector-jira";
const approve = makeFunctionReference<"mutation", { mount: string }, unknown>("connectors:approve");
type Requested = ReadonlyArray<{ provider: string; resourceType: string }>;
const connect = makeFunctionReference<"mutation", { mount: string; accountName: string; enabled: Requested }, unknown>("connectors:connect");
const started = makeFunctionReference<"query", Record<string, never>, ReadonlyArray<{ mount: string; requested: Requested }>>("connectors:started");
const held = makeFunctionReference<"query", Record<string, never>, ReadonlyArray<{ mount: string; connectionId: string; enabled: Requested }>>(
  "connectors:held",
);

/** Stops the local backend, once there is one. */
let stopServer = async (): Promise<void> => {};
let serverUrl: string;

async function convex(args: ReadonlyArray<string>) {
  const child = Bun.spawn(["bunx", "convex", ...args], { cwd: SERVER_DIR, env: localConvexEnvironment, stdout: "pipe", stderr: "pipe" });
  const [stderr, exitCode] = await Promise.all([new Response(child.stderr).text(), child.exited]);
  if (exitCode !== 0) throw new Error(`convex ${args.join(" ")} exited ${exitCode}:\n${stderr}`);
}

/** The local backend `.env.local` names, refusing anything but an anonymous one on this machine. */
function localUrl(): string {
  const deployment = readDeployment(SERVER_DIR);
  const { url } = deployment;
  if (!isAnonymous(deployment)) throw new Error(`refusing to run against ${deployment.name} at ${url}`);
  // Ports 3250 and 3251 belong to another service on this machine.
  if (["3250", "3251"].includes(new URL(url).port)) throw new Error(`refusing ${url}: that port belongs to another service`);
  return url;
}

beforeAll(async () => {
  await convex(["init"]);
  localUrl();
  const devServer = Bun.spawn(["bunx", "convex", "dev", "--tail-logs", "disable", "--typecheck", "disable"], {
    cwd: SERVER_DIR,
    env: localConvexEnvironment,
    stdout: "ignore",
    stderr: "pipe",
  });
  stopServer = async () => {
    // SIGINT lets convex dev stop its local backend; killing it harder would orphan the backend.
    devServer.kill("SIGINT");
    const exited = devServer.exited.then(() => true);
    if (!(await Promise.race([exited, Bun.sleep(20_000).then(() => false)]))) devServer.kill("SIGKILL");
  };
  const ready = Promise.withResolvers<void>();
  const follow = async () => {
    let printed = "";
    for await (const chunk of devServer.stderr) {
      printed += new TextDecoder().decode(chunk);
      if (/Convex functions ready/.test(printed)) ready.resolve();
    }
    ready.reject(new Error(`convex dev stopped before the functions were ready:\n${printed}`));
  };
  follow().catch(ready.reject);
  await ready.promise;
  serverUrl = localUrl();
}, TIMEOUT);

beforeEach(async () => {
  await new ConvexHttpClient(serverUrl).mutation(reset, {});
});

afterAll(async () => {
  await stopServer();
});

const visitConnectors = (scenario: "member" | "add" | "sign-in" | "install-blocked" | "coexistence") =>
  Effect.scoped(
    Effect.gen(function* () {
      const role = scenario === "member" ? "member" : "owner";
      const client = new ConvexHttpClient(serverUrl);
      const { origin } = yield* serveWebsite();
      const { page, pageErrors } = yield* openWebsiteInBrowser({
        origin,
        productionServerUrl: convexUrl,
        localServerUrl: origin,
        productionSiteUrl: convexSiteUrl,
        localSiteUrl: origin,
      });
      mkdirSync(".e2e/layout", { recursive: true });
      const capture = async (name: string) => {
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        await page.screenshot({ path: `.e2e/layout/connector-page-${role}-${name}.png`, fullPage: true });
      };
      const button = (name: string) => page.getByRole("button", { name, exact: true });
      const box = (name: string) => page.getByRole("checkbox", { name, exact: true });
      const expectUnchecked = async (names: ReadonlyArray<string>) => {
        for (const name of names) expect(await getAttribute(box(name), "aria-checked")).toEqual(Option.some("false"));
      };
      const organizationServer = new URL(serverUrl);
      /** `row`: "Not connected", or one of its accounts and that account's status. */
      const openConnector = async (name: string, row: string) => {
        await button(row.includes(", ") ? `Open ${name} ${row}` : `Open ${name}, ${row}`).click();
        await page.getByText(name, { exact: true }).first().waitFor();
      };
      const back = () => page.getByRole("link", { name: "Back to Connectors", exact: true }).click();

      yield* inBrowser("open the Connectors tab", async () => {
        await page.setViewportSize({ width: 390, height: 844 });
        await client.mutation(syncSession, { sessionToken: deriveOrgSessionToken(sessionToken, organization), role });
        if (scenario === "install-blocked") await client.mutation(publish, { deployed: false, installBlocked: lockBlocked });
        if (scenario === "sign-in")
          await client.mutation(connect, {
            mount: "cloudflare",
            accountName: "fixture-cloudflare",
            enabled: [
              { provider: "domain-host", resourceType: "zone" },
              { provider: "domain-host", resourceType: "dns-record" },
            ],
          });
        if (scenario === "coexistence") await client.mutation(connect, { mount: "gitHostGithub", accountName: "legacy-github", enabled: [] });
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
                value = { appearance: "system", tabStyle: "flat" };
                break;
              case "organizations:list":
                value = [{ name: organization, codeRepositories: [], convexServer: { hosting: "managed", url: serverUrl } }];
                break;
              case "organizationMemberships:list":
                value = { role, users: [] };
                break;
              case "packageIndex:list": {
                const { kind } = args;
                const names =
                  kind === "abstraction"
                    ? indexedAbstracts
                    : kind === "resource-provider"
                      ? indexedResourceProviders
                      : kind === "workflow"
                        ? ["jive-agentic-workflow-example"]
                        : indexedConnectors;
                value = names.map((name) => ({ name, kind, firstSeenAt: 0, npmUrl: `https://www.npmjs.com/package/${name}` }));
                break;
              }
              default:
                return UNREACHABLE;
            }
            return value;
          },
        });
        await page.route(
          (url) => url.host === organizationServer.host,
          (route) => route.continue(),
        );
        await page.route(`https://registry.npmjs.org/${jira}/latest`, (route) =>
          route.fulfill({ headers: { "access-control-allow-origin": origin }, json: { version: "0.2.1" } }),
        );
        await page.goto(origin + "/organizations?name=" + encodeURIComponent(organization));
        await page.evaluate((token) => sessionStorage.setItem("jive.session.token", token), sessionToken);
        await page.reload();
        const cloudflareRows =
          scenario === "sign-in" ? ["Open Cloudflare", "Open Cloudflare fixture-cloudflare, Connected"] : ["Open Cloudflare, Not connected"];
        await button(scenario === "sign-in" ? "Open Cloudflare" : "Open Cloudflare, Not connected").waitFor();
        const githubRows =
          scenario === "coexistence"
            ? ["Open GitHub (gitHostGithub)", "Open GitHub (gitHostGithub) legacy-github, Connected", "Open GitHub (github), Not connected"]
            : ["Open GitHub, Not connected"];
        expect(await page.getByRole("button", { name: /^Open / }).evaluateAll((rows) => rows.map((row) => window.inPage.attribute(row, "aria-label")))).toEqual(
          [...cloudflareRows, "Open DigitalOcean, Not connected", ...githubRows, "Open jira, Not installed"],
        );
        await capture("0-connectors");
      });

      if (role === "member") {
        yield* inBrowser("a member sees each connector's detail state and can't change them", async () => {
          await openConnector("GitHub", "Not connected");
          await page.getByText("No accounts connected.", { exact: true }).waitFor();
          expect(await page.getByRole("checkbox").count()).toBe(0);
          expect(await button("Connect").count()).toBe(0);
          await back();
          await openConnector("jira", "Not installed");
          await page.getByText(`jira isn’t installed in ${organization}.`, { exact: true }).waitFor();
          expect(await button("+ Install connector").count()).toBe(0);
          expect(pageErrors).toEqual([]);
        });
        return;
      }

      if (scenario === "coexistence") {
        yield* inBrowser("keep resource permissions and sign-ins attached to their GitHub mounts", async () => {
          const pages = [{ provider: "static-site-host", resourceType: "site" }];
          await button("Open GitHub (gitHostGithub)").click();
          await page.getByText("legacy-github", { exact: true }).waitFor();
          await page.getByText("All connector permissions", { exact: true }).waitFor();
          expect(await page.getByRole("checkbox").count()).toBe(0);
          await button("+ Add connection").click();
          await button("Connect GitHub").click();
          await page.getByText("LEGACY-2222", { exact: true }).waitFor();
          expect(await client.query(started, {})).toEqual([{ mount: "gitHostGithub", requested: [] }]);
          await client.mutation(approve, { mount: "gitHostGithub" });
          await page.getByText("LEGACY-2222", { exact: true }).waitFor({ state: "detached" });
          await page.getByText("legacy-github", { exact: true }).waitFor();
          await page.getByRole("link", { name: "Back to GitHub (gitHostGithub)", exact: true }).click();
          await back();

          await openConnector("GitHub (github)", "Not connected");
          await page.getByText("No accounts connected.", { exact: true }).waitFor();
          expect(await page.getByRole("checkbox").count()).toBe(0);
          await button("Connect").click();
          await button("Continue").click();
          await expectUnchecked(["Repositories", "Organizations", "Pages sites"]);
          await box("Pages sites").click();
          await page.getByText("Publish the repositories' Pages sites.", { exact: true }).waitFor();
          await button("Continue").click();
          await page.getByText("GHUB-1111", { exact: true }).waitFor();
          expect(await client.query(started, {})).toEqual([{ mount: "github", requested: pages }]);
          await client.mutation(approve, { mount: "github" });
          await page.getByText("Pages sites: site:write", { exact: true }).waitFor();
          expect(await client.query(held, {})).toEqual([
            { mount: "gitHostGithub", connectionId: "gitHostGithub:connection-1", enabled: [] },
            { mount: "github", connectionId: "github:connection-1", enabled: pages },
          ]);
          expect(pageErrors).toEqual([]);
        });
        return;
      }

      /** Checks the boxes, reads the warning, signs in and approves the code at the outside system. */
      const signIn = async (input: { readonly mount: string; readonly boxes: ReadonlyArray<string>; readonly button: string; readonly code: string }) => {
        for (const name of input.boxes) await box(name).click();
        await button(input.button).click();
        await page.getByText(input.code, { exact: true }).waitFor();
        await client.mutation(approve, { mount: input.mount });
        await page.getByText("fixture-org-bot", { exact: true }).waitFor();
      };

      if (scenario === "add" || scenario === "install-blocked") {
        yield* inBrowser("install an indexed connector once GitHub is connected", async () => {
          const install = button("+ Install connector");
          await openConnector("jira", "Not installed");
          await page.getByText(`jira isn’t installed in ${organization}.`, { exact: true }).waitFor();
          await page.getByText("Needs a git-host account that can write to fixture-org/fixture-org-organization", { exact: true }).waitFor();
          expect(await install.isDisabled()).toBe(true);
          await back();
          await openConnector("GitHub", "Not connected");
          await button("Connect").click();
          await button("Continue").click();
          await signIn({ mount: "github", boxes: ["Repositories"], button: "Continue", code: "GHUB-1111" });
          await page.getByRole("link", { name: "Back to GitHub", exact: true }).click();
          await back();
          await openConnector("jira", "Not installed");
          if (scenario === "install-blocked") {
            await page.getByText(lockBlocked, { exact: true }).waitFor();
            expect(await install.isDisabled()).toBe(true);
            return;
          }
          await install.click();
          await page.getByText("Deploying", { exact: true }).waitFor();
          await page.getByRole("link", { name: "a1b2c3d", exact: true }).waitFor();
          expect(await install.count()).toBe(0);
          await client.mutation(publish, { deployed: true });
          await button("Connect").click();
          await box("Boards").click();
          await button("Continue").click();
          await page.getByText("JIRA-3333", { exact: true }).waitFor();
          expect(pageErrors).toEqual([]);
        });
        return;
      }

      yield* inBrowser("sign in to GitHub for the checked resources only", async () => {
        await openConnector("GitHub", "Not connected");
        await page.getByText("No accounts connected.", { exact: true }).waitFor();
        expect(await page.getByRole("checkbox").count()).toBe(0);
        await button("Connect").click();
        await page.getByRole("link", { name: "Back to GitHub", exact: true }).waitFor();
        expect(await page.getByRole("link", { name: "Back to Connectors", exact: true }).count()).toBe(0);
        await page.getByRole("radio", { name: "Personal account", exact: true }).waitFor();
        await page.getByText("Use your personal account.", { exact: true }).waitFor();
        await page.getByRole("radio", { name: "Jive GitHub App", exact: true }).click();
        await page.getByText("Install for an organization.", { exact: true }).waitFor();
        await button("Continue").click();
        await expectUnchecked(["Repositories", "Organizations", "Pages sites"]);
        expect(await page.getByText("GitHub will grant", { exact: true }).count()).toBe(0);
        expect(await button("Continue").isDisabled()).toBe(true);
        await capture("1-github-unchecked");
        const repositories = box("Repositories");
        expect((await boxOf(repositories)).width).toBeGreaterThan(300);
        await repositories.press("Space");
        await box("Pages sites").click();
        expect(await getAttribute(box("Repositories"), "aria-checked")).toEqual(Option.some("true"));
        await page.getByText("GitHub will grant", { exact: true }).waitFor();
        await page.getByText("Read and write every repository the account can reach, including private ones.", { exact: true }).waitFor();
        await page.getByText("Publish the repositories' Pages sites.", { exact: true }).waitFor();
        await button("Continue").click();
        const organizationInput = page.getByRole("textbox", { name: "Organization", exact: true });
        await organizationInput.fill(organization);
        await capture("2-github-checked");
        await button("Continue").click();
        await page.getByText("GHUB-1111", { exact: true }).waitFor();
        expect(await client.query(started, {})).toEqual([
          {
            mount: "github",
            requested: [
              { provider: "git-host", resourceType: "repository" },
              { provider: "static-site-host", resourceType: "site" },
            ],
          },
        ]);
        await client.mutation(approve, { mount: "github" });
        await page.getByText("fixture-org-bot", { exact: true }).waitFor();
        await page.getByText("Repositories: repository:write", { exact: true }).waitFor();
        await page.getByText("Pages sites: site:write", { exact: true }).waitFor();
        expect(await page.getByRole("checkbox").count()).toBe(0);
        await button("Edit").waitFor();
        await page.getByRole("link", { name: "Back to GitHub", exact: true }).waitFor();
        expect(await page.getByRole("link", { name: "Back to Connectors", exact: true }).count()).toBe(0);
        await page.getByRole("link", { name: "Back to GitHub", exact: true }).click();
        await back();
        await button("Open GitHub fixture-org-bot, Connected").waitFor();
      });

      yield* inBrowser("replace Cloudflare's token with exactly the checked resources", async () => {
        await button("Open Cloudflare").click();
        await page.getByRole("button", { name: "fixture-cloudflare, Connected", exact: true }).waitFor();
        await page.getByText("Zones: zone:write", { exact: true }).waitFor();
        await page.getByText("DNS records: dns-record:write", { exact: true }).waitFor();
        expect(await page.getByRole("checkbox").count()).toBe(0);
        await button("+ Add connection").waitFor();
        await capture("3-cloudflare-detail");

        await page.getByRole("button", { name: "fixture-cloudflare, Connected", exact: true }).click();
        await page.getByText("Zones: zone:write", { exact: true }).waitFor();
        expect(await page.getByRole("checkbox").count()).toBe(0);
        await button("Edit").click();
        await page.getByRole("link", { name: "Back to Cloudflare", exact: true }).waitFor();
        await page.getByRole("link", { name: "Back to fixture-cloudflare", exact: true }).waitFor();
        expect(await page.getByRole("link", { name: "Back to Connectors", exact: true }).count()).toBe(0);
        for (const name of ["Zones", "DNS records"]) expect(await box(name).isChecked()).toBe(true);
        await expectUnchecked(["Servers", "Deployments", "Buckets"]);
        expect(await page.getByText("New token replaces the current one", { exact: true }).count()).toBe(0);
        await capture("3-cloudflare-enabled");
        await box("Zones").click();
        await box("DNS records").click();

        await box("Servers").click();
        await page.getByText("Edit Workers scripts and D1 databases.", { exact: true }).waitFor();
        await page.getByText("Zones and DNS records stop working, because they aren’t checked.", { exact: true }).waitFor();
        await box("Servers").click();
        expect(await button("Save & reconnect").isDisabled()).toBe(true);

        await box("Zones").click();
        await box("Servers").click();
        await page.getByText("New token replaces the current one", { exact: true }).waitFor();
        await page.getByText("Edit zones.", { exact: true }).waitFor();
        await page.getByText("Edit Workers scripts and D1 databases.", { exact: true }).waitFor();
        await page.getByText("DNS records stop working, because they aren’t checked.", { exact: true }).waitFor();
        await capture("4-cloudflare-checked");
        const saveReconnect = button("Save & reconnect");
        await saveReconnect.scrollIntoViewIfNeeded();
        await capture("4-cloudflare-warning-and-button");
        await saveReconnect.click();
        await page.getByText("CFLR-4444", { exact: true }).waitFor();
        await page.getByText("Copy sign-in code", { exact: true }).waitFor();
        await button("Copy code").click();
        await page.getByText("Approve at Cloudflare", { exact: true }).waitFor();
        await page.getByText("Enable sensitive scopes.", { exact: true }).waitFor();
        await page.getByText("Waiting for you to approve…", { exact: true }).waitFor();
        await capture("4-cloudflare-approval");
        const replacement = [
          { provider: "domain-host", resourceType: "zone" },
          { provider: "backend-host", resourceType: "server" },
        ];
        expect(await client.query(started, {})).toEqual([{ mount: "cloudflare", requested: replacement }]);
        await client.mutation(approve, { mount: "cloudflare" });
        await page.getByText("Servers: server:write", { exact: true }).waitFor();
        expect(await page.getByText("DNS records: dns-record:write", { exact: true }).count()).toBe(0);
        expect(await page.getByRole("checkbox").count()).toBe(0);
        expect((await client.query(held, {})).filter(({ mount }) => mount === "cloudflare")).toEqual([
          {
            mount: "cloudflare",
            connectionId: "cloudflare:connection-1",
            enabled: replacement,
          },
        ]);
        await capture("5-cloudflare-replaced");
        expect(pageErrors).toEqual([]);
      });
    }),
  );

test(
  "a member sees the organization's connectors and changes nothing",
  async () => {
    await Effect.runPromise(visitConnectors("member"));
  },
  TIMEOUT,
);

test(
  "an owner signs in for the checked resources, then replaces a token with a different set",
  async () => {
    await Effect.runPromise(visitConnectors("sign-in"));
  },
  TIMEOUT,
);

test(
  "legacy and replacement GitHub mounts open their own pages, and only the replacement offers resources",
  async () => {
    await Effect.runPromise(visitConnectors("coexistence"));
  },
  TIMEOUT,
);

test.skipIf(!ORGANIZATION_DEPENDENCY_ADD_ENABLED)(
  "an owner installs an indexed connector and reaches its sign-in after deployment",
  async () => {
    await Effect.runPromise(visitConnectors("add"));
  },
  TIMEOUT,
);

test(
  "an owner sees the lockfile blocker without being offered an installation",
  async () => {
    await Effect.runPromise(visitConnectors("install-blocked"));
  },
  TIMEOUT,
);
