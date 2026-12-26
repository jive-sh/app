import { convexSiteUrl, convexUrl } from "@jive-sh/server-client";
import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { makeFunctionReference } from "convex/server";
import { ConvexHttpClient } from "convex/browser";
import { Effect } from "effect";
import { mkdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { ORGANIZATION_DEPENDENCY_ADD_ENABLED } from "../src/organizationDependencyAdd";
import { inBrowser, openWebsiteInBrowser } from "./support/browser";
import { localConvexEnvironment } from "./support/process";
import { serveWebsite } from "./support/website";

/**
 * The Connectors tab's sign-in against an organization's own server: an anonymous local Convex backend standing in for
 * it (`support/connectorServer/`), whose `customJwt` provider verifies the app's token the way an organization's does.
 * The test signs tokens in @jive-sh/server's place (`organizations:accessToken`), and answers Jive's other calls from
 * fixtures. Each connector's page offers its resource types as checkboxes, and a sign-in asks for exactly the checked ones.
 */

const SERVER_DIR = resolve(import.meta.dir, "support/connectorServer");
const TIMEOUT = 5 * 60 * 1000;
const organization = "fixture-org";
const sessionToken = "connector-sign-in-fixture";
const reset = makeFunctionReference<"mutation", Record<string, never>, null>("connectors:reset");
const publish = makeFunctionReference<"mutation", { deployed: boolean; installBlocked?: string }, null>("dependencies:publish");
const lockBlocked = "This organization’s lockfile requires lockfile preparation.";
/** Connector packages by account type, and two by provider kind and system, the layout before jive-abstract-connector 0.10.0, which the tab doesn't offer. */
const indexedConnectors = ["jive-connector-cloudflare", "jive-connector-digitalocean", "jive-connector-github", "jive-connector-jira",
  "jive-connector-git-host-github", "jive-connector-task-board-jira", "jive-connector-observability-datadog"];
const indexedResourceProviders = ["jive-resource-provider-observability"];
const indexedAbstracts = ["jive-abstract-connector", "jive-abstract-connector-git-host", "jive-abstract-resource-provider-git-host",
  "jive-abstract-resource-provider-task-board", "jive-abstract-resource-provider-domain-host"];
const jira = "jive-connector-jira";
const approve = makeFunctionReference<"mutation", { mount: string }, null>("connectors:approve");
type Requested = ReadonlyArray<{ provider: string; resourceType: string }>;
const connect = makeFunctionReference<"mutation", { mount: string; accountName: string; enabled: Requested }, null>("connectors:connect");
const started = makeFunctionReference<"query", Record<string, never>, ReadonlyArray<{ mount: string; requested: Requested }>>("connectors:started");
const held = makeFunctionReference<"query", Record<string, never>, ReadonlyArray<{ mount: string; connectionId: string; enabled: Requested }>>("connectors:held");

const toBase64Url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const encode = (value: unknown) => toBase64Url(new TextEncoder().encode(JSON.stringify(value)));

let signingKey: CryptoKey;
let stopServer: (() => Promise<void>) | undefined;
let serverUrl: string;

async function convex(args: ReadonlyArray<string>) {
  const child = Bun.spawn(["bunx", "convex", ...args], { cwd: SERVER_DIR, env: localConvexEnvironment, stdout: "pipe", stderr: "pipe" });
  const [stderr, exitCode] = await Promise.all([new Response(child.stderr).text(), child.exited]);
  if (exitCode !== 0) throw new Error(`convex ${args.join(" ")} exited ${exitCode}:\n${stderr}`);
}

/** The local backend `.env.local` names, refusing anything but an anonymous one on this machine. */
function localUrl(): string {
  const envLocal = readFileSync(resolve(SERVER_DIR, ".env.local"), "utf8");
  const deployment = envLocal.match(/^CONVEX_DEPLOYMENT=(.*)$/m)?.[1]?.trim() ?? "(none)";
  const url = envLocal.match(/^CONVEX_URL=(.*)$/m)?.[1]?.trim() ?? "(none)";
  if (!deployment.startsWith("anonymous:") || !url.startsWith("http://127.0.0.1:")) throw new Error(`refusing to run against ${deployment} at ${url}`);
  // Ports 3250 and 3251 belong to another service on this machine.
  if (["3250", "3251"].includes(new URL(url).port)) throw new Error(`refusing ${url}: that port belongs to another service`);
  return url;
}

async function signedToken(role: "owner" | "member", audience = organization): Promise<string> {
  const iat = Math.floor(Date.now() / 1000);
  const unsigned = encode({ alg: "ES256", typ: "jive-organization-access+jwt", kid: "test-key" }) + "." + encode({
    iss: "https://api.jive.sh", aud: `jive-organization-access:${audience}`, sub: "account-of-" + role,
    iat, exp: iat + 600, organization, role,
  });
  const signature = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, signingKey, new TextEncoder().encode(unsigned));
  return unsigned + "." + toBase64Url(new Uint8Array(signature));
}

beforeAll(async () => {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  signingKey = pair.privateKey;
  const { kty, crv, x, y } = await crypto.subtle.exportKey("jwk", pair.publicKey);
  const jwks = JSON.stringify({ keys: [{ kty, crv, x, y, alg: "ES256", use: "sig", kid: "test-key" }] });
  await convex(["init"]);
  localUrl();
  await convex(["env", "set", "JIVE_JWKS_URL", `data:text/plain;charset=utf-8;base64,${Buffer.from(jwks).toString("base64")}`]);
  await convex(["env", "set", "ACCEPTED_AUDIENCE", `jive-organization-access:${organization}`]);
  const devServer = Bun.spawn(["bunx", "convex", "dev", "--tail-logs", "disable", "--typecheck", "disable"], {
    cwd: SERVER_DIR, env: localConvexEnvironment, stdout: "ignore", stderr: "pipe",
  });
  stopServer = async () => {
    // SIGINT lets convex dev stop its local backend; killing it harder would orphan the backend.
    devServer.kill("SIGINT");
    await Promise.race([devServer.exited, Bun.sleep(20_000)]);
    if (devServer.exitCode === null) devServer.kill("SIGKILL");
  };
  let printed = "";
  const reader = (devServer.stderr as ReadableStream<Uint8Array>).getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) throw new Error(`convex dev stopped before the functions were ready:\n${printed}`);
    printed += new TextDecoder().decode(value);
    if (/Convex functions ready/.test(printed)) break;
  }
  void (async () => { while (!(await reader.read()).done); })();
  serverUrl = localUrl();
}, TIMEOUT);

beforeEach(async () => {
  await new ConvexHttpClient(serverUrl).mutation(reset, {});
});

afterAll(async () => {
  await stopServer?.();
});

const visitConnectors = (scenario: "member" | "add" | "sign-in" | "install-blocked" | "coexistence" | "picker") => Effect.scoped(Effect.gen(function* () {
  const role = scenario === "member" ? "member" : "owner";
  const client = new ConvexHttpClient(serverUrl);
  const { origin } = yield* serveWebsite();
  const { page, pageErrors } = yield* openWebsiteInBrowser({
    origin, productionServerUrl: convexUrl, localServerUrl: origin, productionSiteUrl: convexSiteUrl, localSiteUrl: origin,
  });
  let acceptsIdentity = scenario !== "picker";
  let saves = 0;
  let chosen = false;
  const tokensAsked: Array<unknown> = [];
  mkdirSync(".e2e/layout", { recursive: true });
  const capture = async (name: string) => {
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: `.e2e/layout/connector-page-${role}-${name}.png`, fullPage: true });
  };
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const box = (name: string) => page.getByRole("checkbox", { name, exact: true });
  const enabledRow = (name: string, provider: string) => page.getByRole("group", { name: `${name}, ${provider}, enabled`, exact: true });
  const expectUnchecked = async (names: ReadonlyArray<string>) => {
    for (const name of names) expect(await box(name).getAttribute("aria-checked")).toBe("false");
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
    if (scenario === "install-blocked") await client.mutation(publish, { deployed: false, installBlocked: lockBlocked });
    if (scenario === "sign-in") await client.mutation(connect, { mount: "cloudflare", accountName: "fixture-cloudflare", enabled: [
      { provider: "domain-host", resourceType: "zone" }, { provider: "domain-host", resourceType: "dns-record" },
    ] });
    if (scenario === "coexistence") await client.mutation(connect, { mount: "gitHostGithub", accountName: "legacy-github", enabled: [] });
    await page.route("**/*", async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin === origin || url.host === organizationServer.host) return await route.continue();
      if (url.href === `https://registry.npmjs.org/${jira}/latest`) {
        return await route.fulfill({ headers: { "access-control-allow-origin": origin }, json: { version: "0.2.1" } });
      }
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
        case "organizations:list": value = [{ name: organization, codeRepositories: [], convexServer: { hosting: "managed", url: serverUrl } }]; break;
        case "organizationMemberships:list": value = { role, users: [] }; break;
        case "organizations:requiredResources": value = scenario === "picker" ? [{
          name: "infrastructureRepository", provider: "git-host", type: "repository", label: "Infrastructure repository", chosen,
        }] : []; break;
        case "organizations:chooseRequiredResource":
          if (scenario !== "picker" || args?.sessionToken !== sessionToken || args?.name !== organization ||
              args?.resource !== "infrastructureRepository" || args?.connection !== "github:connection-1" || args?.instance !== "repo-42") {
            return await route.abort();
          }
          saves++;
          chosen = saves === 2;
          value = chosen ? { status: "recorded", repository: { owner: organization, name: "infra" } }
            : { status: "refused", reason: "Try again" };
          break;
        case "organizations:accessToken":
          tokensAsked.push(args);
          value = { token: await signedToken(role, acceptsIdentity ? organization : "other-fixture-org"), expiresAt: Date.now() + 600_000 };
          break;
        case "packageIndex:list": {
          const kind = args?.kind;
          const names = kind === "abstraction" ? indexedAbstracts
            : kind === "resource-provider" ? indexedResourceProviders
            : kind === "workflow" ? ["jive-agentic-workflow-example"]
            : indexedConnectors;
          value = names.map((name) => ({ name, kind, firstSeenAt: 0, npmUrl: `https://www.npmjs.com/package/${name}` }));
          break;
        }
        default: return await route.abort();
      }
      await route.fulfill({ status: 200, headers, json: { status: "success", value, logLines: [] } });
    });
    await page.goto(origin + "/organizations?name=" + encodeURIComponent(organization));
    await page.evaluate((token) => sessionStorage.setItem("jive.session.token", token), sessionToken);
    await page.reload();
    if (scenario === "picker") {
      const setup = page.getByRole("group", { name: "Required resources", exact: true });
      await setup.getByText("Organization connector unavailable").waitFor();
      const previousRequests = tokensAsked.length;
      acceptsIdentity = true;
      await setup.getByRole("button", { name: "Retry", exact: true }).click();
      await setup.getByRole("button", { name: "Connect GitHub", exact: true }).waitFor();
      expect(tokensAsked.length).toBeGreaterThan(previousRequests);
    }
    const cloudflareRows = scenario === "sign-in" ? ["Open Cloudflare", "Open Cloudflare fixture-cloudflare, Connected"] : ["Open Cloudflare, Not connected"];
    await button(cloudflareRows[0]!).waitFor();
    expect(tokensAsked[0]).toEqual({ sessionToken, organization });
    const githubRows = scenario === "coexistence"
      ? ["Open GitHub (gitHostGithub)", "Open GitHub (gitHostGithub) legacy-github, Connected", "Open GitHub (github), Not connected"]
      : ["Open GitHub, Not connected"];
    expect(await page.getByRole("button", { name: /^Open / }).evaluateAll((rows) => rows.map((row) => row.getAttribute("aria-label"))))
      .toEqual([...cloudflareRows, "Open DigitalOcean, Not connected", ...githubRows, "Open jira, Not installed"]);
    await capture("0-connectors");
  });

  if (scenario === "picker") {
    yield* inBrowser("choose the infrastructure repository with the organization's GitHub connection", async () => {
      const setup = page.getByRole("group", { name: "Required resources", exact: true });
      const action = (name: string) => setup.getByRole("button", { name, exact: true });
      await action("Connect GitHub").click();
      await setup.getByText("GHUB-1111").waitFor();
      expect(await client.query(started, {})).toEqual([{ mount: "github", requested: [{ provider: "git-host", resourceType: "repository" }] }]);
      await client.mutation(approve, { mount: "github" });
      await setup.getByText("Repositories unavailable").waitFor();
      await client.mutation(makeFunctionReference<"mutation">("connectors:publishRepository"), {
        id: "repo-42", name: organization + "/infra", defaultBranch: "main",
      });
      await action("Retry").click();
      await action("Repository").click();
      await action(organization + "/infra").click();
      await action("Choose").evaluate((element) => {
        (element as HTMLElement).click();
        (element as HTMLElement).click();
      });
      await setup.getByText("Try again").waitFor();
      expect(saves).toBe(1);
      await action("Choose").click();
      await setup.waitFor({ state: "detached" });
      await page.reload();
      await button("Open GitHub fixture-org-bot, Connected").waitFor();
      expect(await setup.count()).toBe(0);
      expect(saves).toBe(2);
      expect(pageErrors).toEqual([]);
    });
    return;
  }

  if (role === "member") {
    yield* inBrowser("a member sees each connector's resources and can't change them", async () => {
      await openConnector("GitHub", "Not connected");
      expect(await box("Repositories").getAttribute("aria-disabled")).toBe("true");
      expect(await page.getByRole("button", { name: /^Sign in/ }).count()).toBe(0);
      await back();
      await openConnector("jira", "Not installed");
      await page.getByText(`jira isn’t installed in ${organization}.`, { exact: true }).waitFor();
      expect(await button("+ Install connector").count()).toBe(0);
      expect(pageErrors).toEqual([]);
    });
    return;
  }

  if (scenario === "coexistence") {
    yield* inBrowser("keep offers and sign-ins attached to their GitHub mounts", async () => {
      const pages = [{ provider: "static-site-host", resourceType: "site" }];
      await openConnector("GitHub (gitHostGithub)", "legacy-github, Connected");
      await page.getByText("legacy-github · Connected", { exact: true }).waitFor();
      expect(await page.getByText("Enabled", { exact: true }).count()).toBe(0);
      expect(await page.getByRole("checkbox").count()).toBe(0);
      expect(await button("Create new token").count()).toBe(0);
      await button("+ Connect another account").click();
      await button("Sign in to GitHub").click();
      await page.getByText("LEGACY-2222", { exact: true }).waitFor();
      expect(await client.query(started, {})).toEqual([{ mount: "gitHostGithub", requested: [] }]);
      await client.mutation(approve, { mount: "gitHostGithub" });
      await page.getByText("LEGACY-2222", { exact: true }).waitFor({ state: "detached" });
      await page.getByText("legacy-github · Connected", { exact: true }).waitFor();
      await back();

      await openConnector("GitHub (github)", "Not connected");
      expect(await enabledRow("Repositories", "Git host").count()).toBe(0);
      await expectUnchecked(["Repositories", "Organizations", "Pages sites"]);
      await box("Pages sites").click();
      await page.getByText("Publish the repositories' Pages sites.", { exact: true }).waitFor();
      await button("Sign in to GitHub").click();
      await page.getByText("GHUB-1111", { exact: true }).waitFor();
      expect(await client.query(started, {})).toEqual([{ mount: "github", requested: pages }]);
      await client.mutation(approve, { mount: "github" });
      await enabledRow("Pages sites", "Static site host").waitFor();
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
    await page.getByText("fixture-org-bot · Connected", { exact: true }).waitFor();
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
      await signIn({ mount: "github", boxes: ["Repositories"], button: "Sign in to GitHub", code: "GHUB-1111" });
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
      await box("Boards").click();
      await button("Sign in to Jira").click();
      await page.getByText("JIRA-3333", { exact: true }).waitFor();
      expect(pageErrors).toEqual([]);
    });
    return;
  }

  yield* inBrowser("sign in to GitHub for the checked resources only", async () => {
    await openConnector("GitHub", "Not connected");
    await page.getByText("Not connected", { exact: true }).waitFor();
    await expectUnchecked(["Repositories", "Organizations", "Pages sites"]);
    expect(await page.getByText("GitHub will grant", { exact: true }).count()).toBe(0);
    expect(await page.getByRole("button", { name: /^Sign in/ }).count()).toBe(0);
    await capture("1-github-unchecked");
    const repositories = box("Repositories");
    expect((await repositories.boundingBox())?.width).toBeGreaterThan(350);
    await repositories.press("Space");
    await box("Pages sites").click();
    expect(await box("Repositories").getAttribute("aria-checked")).toBe("true");
    await page.getByText("GitHub will grant", { exact: true }).waitFor();
    await page.getByText("Read and write every repository the account can reach, including private ones. Publish the repositories' Pages sites.", { exact: true }).waitFor();
    await capture("2-github-checked");
    await button("Sign in to GitHub").click();
    await page.getByText("GHUB-1111", { exact: true }).waitFor();
    expect(await client.query(started, {})).toEqual([{ mount: "github", requested: [
      { provider: "git-host", resourceType: "repository" }, { provider: "static-site-host", resourceType: "site" },
    ] }]);
    await client.mutation(approve, { mount: "github" });
    await page.getByText("fixture-org-bot · Connected", { exact: true }).waitFor();
    await enabledRow("Repositories", "Git host").waitFor();
    await enabledRow("Pages sites", "Static site host").waitFor();
    await expectUnchecked(["Repositories", "Organizations", "Pages sites"]);
    expect(await page.getByRole("button", { name: /^Create new token$|^Sign in/ }).count()).toBe(0);
    await back();
    await button("Open GitHub fixture-org-bot, Connected").waitFor();
  });

  yield* inBrowser("replace Cloudflare's token with exactly the checked resources", async () => {
    await openConnector("Cloudflare", "fixture-cloudflare, Connected");
    await page.getByText("fixture-cloudflare · Connected", { exact: true }).waitFor();
    await page.getByText("Enabled", { exact: true }).waitFor();
    await enabledRow("Zones", "Domain host").waitFor();
    await enabledRow("DNS records", "Domain host").waitFor();
    expect(await enabledRow("DNS records", "Domain host").getByRole("checkbox").count()).toBe(0);
    const offers = ["Zones", "DNS records", "Servers", "Deployments", "Buckets"];
    await expectUnchecked(offers);
    expect(await page.getByText("New token replaces the current one", { exact: true }).count()).toBe(0);
    expect(await button("Create new token").count()).toBe(0);
    await capture("3-cloudflare-unchecked");

    await box("Servers").click();
    await page.getByText("Edit Workers scripts and D1 databases. Zones and DNS records stop working, because they aren’t checked.", { exact: true }).waitFor();
    await box("Servers").click();
    expect(await button("Create new token").count()).toBe(0);

    await box("Zones").click();
    await box("Servers").click();
    await page.getByText("New token replaces the current one", { exact: true }).waitFor();
    await page.getByText("Edit zones. Edit Workers scripts and D1 databases. DNS records stop working, because they aren’t checked.", { exact: true }).waitFor();
    await capture("4-cloudflare-checked");
    const createToken = button("Create new token");
    await createToken.scrollIntoViewIfNeeded();
    await capture("4-cloudflare-warning-and-button");
    await createToken.click();
    await page.getByText("CFLR-4444", { exact: true }).waitFor();
    const replacement = [{ provider: "domain-host", resourceType: "zone" }, { provider: "backend-host", resourceType: "server" }];
    expect(await client.query(started, {})).toEqual([{ mount: "cloudflare", requested: replacement }]);
    await client.mutation(approve, { mount: "cloudflare" });
    await enabledRow("Servers", "Backend host").waitFor();
    await enabledRow("DNS records", "Domain host").waitFor({ state: "detached" });
    await expectUnchecked(offers);
    expect(await button("Create new token").count()).toBe(0);
    expect((await client.query(held, {})).find(({ mount }) => mount === "cloudflare")).toEqual({
      mount: "cloudflare", connectionId: "cloudflare:connection-1", enabled: replacement,
    });
    await capture("5-cloudflare-replaced");
    expect(pageErrors).toEqual([]);
  });
}));

test("a member sees the organization's connectors and changes nothing", async () => {
  await Effect.runPromise(visitConnectors("member"));
}, TIMEOUT);

test("an owner signs in for the checked resources, then replaces a token with a different set", async () => {
  await Effect.runPromise(visitConnectors("sign-in"));
}, TIMEOUT);

test("legacy and replacement GitHub mounts open their own pages, and only the replacement offers resources", async () => {
  await Effect.runPromise(visitConnectors("coexistence"));
}, TIMEOUT);

test.skipIf(!ORGANIZATION_DEPENDENCY_ADD_ENABLED)("an owner installs an indexed connector and reaches its sign-in after deployment", async () => {
  await Effect.runPromise(visitConnectors("add"));
}, TIMEOUT);

test("an owner sees the lockfile blocker without being offered an installation", async () => {
  await Effect.runPromise(visitConnectors("install-blocked"));
}, TIMEOUT);


test("an owner connects GitHub and retries listing and recording the required repository", async () => {
  await Effect.runPromise(visitConnectors("picker"));
}, TIMEOUT);
