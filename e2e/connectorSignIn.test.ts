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
 * fixtures. A sign-in by device code runs one connector after another on one screen.
 */

const SERVER_DIR = resolve(import.meta.dir, "support/connectorServer");
const TIMEOUT = 5 * 60 * 1000;
const organization = "fixture-org";
const sessionToken = "connector-sign-in-fixture";
const reset = makeFunctionReference<"mutation", Record<string, never>, null>("connectors:reset");
const publish = makeFunctionReference<"mutation", { deployed: boolean; installBlocked?: string }, null>("dependencies:publish");
const lockBlocked = "This organization’s lockfile requires lockfile preparation.";
const indexedProviders = new Map([
  ["jive-connector-compute-digitalocean", "DigitalOcean"],
  ["jive-connector-git-host-github", "GitHub"],
  ["jive-connector-git-host-acme", "Other Provider"],
  ["jive-connector-static-site-host-github-pages", "GitHub Pages"],
  ["jive-connector-task-board-jira", "Jira Cloud"],
]);
const jira = "jive-connector-task-board-jira";
const approve = makeFunctionReference<"mutation", { mount: string }, null>("connectors:approve");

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

async function signedToken(role: "owner" | "member"): Promise<string> {
  const iat = Math.floor(Date.now() / 1000);
  const unsigned = encode({ alg: "ES256", typ: "jive-organization-access+jwt", kid: "test-key" }) + "." + encode({
    iss: "https://api.jive.sh", aud: `jive-organization-access:${organization}`, sub: "account-of-" + role,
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

const visitConnectors = (scenario: "member" | "add" | "sign-in" | "install-blocked") => Effect.scoped(Effect.gen(function* () {
  const role = scenario === "member" ? "member" : "owner";
  const { origin } = yield* serveWebsite();
  const { page, pageErrors } = yield* openWebsiteInBrowser({
    origin, productionServerUrl: convexUrl, localServerUrl: origin, productionSiteUrl: convexSiteUrl, localSiteUrl: origin,
  });
  const tokensAsked: Array<unknown> = [];
  mkdirSync(".e2e/layout", { recursive: true });
  const capture = (name: string) => page.screenshot({ path: `.e2e/layout/connector-sign-in-${role}-${name}.png` });
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const category = page.getByRole("tablist", { name: "Connector category" }).getByRole("tab");
  const organizationServer = new URL(serverUrl);

  yield* inBrowser("open the Connectors tab", async () => {
    await page.setViewportSize({ width: 412, height: 915 });
    if (scenario === "install-blocked") await new ConvexHttpClient(serverUrl).mutation(publish, { deployed: false, installBlocked: lockBlocked });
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
        case "organizations:accessToken":
          tokensAsked.push(args);
          value = { token: await signedToken(role), expiresAt: Date.now() + 600_000 };
          break;
        case "packageIndex:list": {
          const kind = args?.kind;
          const names = kind === "abstraction" ? ["task-board", "static-site-host", "compute", "git-host"].map((suffix) =>
            "jive-abstract-connector-" + suffix).concat("jive-abstract-connector") : kind === "workflow" ? ["jive-agentic-workflow-example"] : [...indexedProviders.keys()];
          value = names.map((name) => ({ name, kind, displayName: indexedProviders.get(name), firstSeenAt: 0, npmUrl: `https://www.npmjs.com/package/${name}` }));
          break;
        }
        default: return await route.abort();
      }
      await route.fulfill({ status: 200, headers, json: { status: "success", value, logLines: [] } });
    });
    await page.goto(origin + "/organizations");
    await page.evaluate((token) => sessionStorage.setItem("jive.session.token", token), sessionToken);
    await page.reload();
    await category.waitFor();
    expect(tokensAsked[0]).toEqual({ sessionToken, organization });
    if (scenario !== "add") {
      await page.getByText("⚠ Not connected", { exact: true }).waitFor();
      await capture("1-not-connected");
    }
  });

  if (role === "member") {
    yield* inBrowser("a member sees no Connect button", async () => {
      expect(await button("Connect github").count()).toBe(0);
      await category.click();
      await page.getByRole("button", { name: "task-board (0 installed)", exact: true }).click();
      await page.getByText(`jira isn’t installed in ${organization}.`, { exact: true }).waitFor();
      expect(await button("+ Install connector").count()).toBe(0);
      expect(pageErrors).toEqual([]);
    });
    return;
  }

  if (scenario === "add" || scenario === "install-blocked") {
    yield* inBrowser("select an indexed but uninstalled connector", async () => {
      const client = new ConvexHttpClient(serverUrl);
      const categories = page.getByRole("list", { name: "Connector categories", exact: true });
      const providers = page.getByRole("list", { name: "Connectors", exact: true });
      const connector = page.getByRole("tablist", { name: "Connector", exact: true }).getByRole("tab");
      const install = button("+ Install connector");
      const chooseJira = async () => {
        await category.click();
        await categories.getByRole("button", { name: "task-board (0 installed)", exact: true }).click();
        await connector.click();
        expect(await providers.getByRole("button").allTextContents()).toEqual(["jira(not installed)", "create new"]);
        await providers.getByRole("button", { name: "jira (not installed)", exact: true }).click();
        await page.getByText(`jira isn’t installed in ${organization}.`, { exact: true }).waitFor();
      };
      await chooseJira();
      await page.getByText("Needs a git-host account that can write to fixture-org/fixture-org-organization", { exact: true }).waitFor();
      expect(await install.isDisabled()).toBe(true);
      expect(await button("Connect GitHub").count()).toBe(0);
      await category.click();
      await categories.getByRole("button", { name: "git-host (1 installed)", exact: true }).click();
      await button("Connect github").click();
      await page.getByText("GHUB-1111", { exact: true }).waitFor();
      await client.mutation(approve, { mount: "gitHostGithub" });
      await page.getByText("PAGE-2222", { exact: true }).waitFor();
      await client.mutation(approve, { mount: "staticSiteHostGithubPages" });
      await page.getByText("fixture-org-bot · ✓ Connected", { exact: true }).waitFor();
      await chooseJira();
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
      await button("Connect jira").click();
      await page.getByText("JIRA-3333", { exact: true }).waitFor();
      expect(pageErrors).toEqual([]);
    });
    return;
  }

  yield* inBrowser("connect GitHub, then GitHub Pages on the same screen", async () => {
    const client = new ConvexHttpClient(serverUrl);
    const connector = page.getByRole("tablist", { name: "Connector", exact: true }).getByRole("tab");
    await category.click();
    const categoryRows = page.getByRole("list", { name: "Connector categories", exact: true }).getByRole("button");
    expect(await categoryRows.nth(1).getAttribute("aria-pressed")).toBe("true");
    const labelLeft = async (label: string) => (await categoryRows.getByText(label, { exact: true }).boundingBox())?.x;
    expect(await labelLeft("compute")).toBe(await labelLeft("git-host"));
    expect(await categoryRows.allTextContents())
      .toEqual(["compute(1 installed)", "git-host(1 installed)", "static-site-host(1 installed)", "task-board(0 installed)"]);
    await category.click();
    await connector.click();
    const providers = page.getByRole("list", { name: "Connectors", exact: true });
    await providers.getByRole("button", { name: "github (0 connected)", exact: true }).waitFor();
    expect(await providers.getByRole("button").allTextContents()).toEqual(["acme(not installed)", "github(0 connected)", "create new"]);
    const createNew = providers.getByRole("button", { name: "create new", exact: true });
    expect(await createNew.getAttribute("aria-pressed")).toBe("false");
    await createNew.click();
    const description = page.getByRole("textbox", { name: "Describe the connector you want" });
    await description.waitFor();
    expect(await description.isDisabled()).toBe(true);
    expect(await description.getAttribute("placeholder")).toBe("e.g. a git-host connector for …");
    expect(await button("Build with agent").isDisabled()).toBe(true);
    expect(await page.getByText("Coming soon", { exact: true }).isVisible()).toBe(true);
    await connector.click();
    expect(await createNew.getAttribute("aria-pressed")).toBe("true");
    await providers.getByRole("button", { name: "github (0 connected)", exact: true }).click();
    await button("Connect github").click();
    await page.getByText("GHUB-1111", { exact: true }).waitFor();
    expect(await page.getByText("Next", { exact: true }).count()).toBe(1);
    await capture("2-github-code");
    await client.mutation(approve, { mount: "gitHostGithub" });
    await page.getByText("PAGE-2222", { exact: true }).waitFor();
    await page.getByText("✓ Connected", { exact: true }).waitFor();
    expect(await page.getByText("GHUB-1111", { exact: true }).count()).toBe(0);
    await capture("3-pages-code");
    await client.mutation(approve, { mount: "staticSiteHostGithubPages" });
    await page.getByText("fixture-org-bot · ✓ Connected", { exact: true }).waitFor();
    await page.getByText("fixture-org/fixture-org-organization", { exact: true }).waitFor();
    await capture("4-connected");
    await button("+ Connect another account").click();
    await page.getByText("GHUB-1111", { exact: true }).waitFor();
    await client.mutation(approve, { mount: "gitHostGithub" });
    await page.getByText("fixture-org-alternate · ✓ Connected", { exact: true }).waitFor();
    await connector.click();
    await providers.getByRole("button", { name: "github (2 connected)", exact: true }).waitFor();
    expect(pageErrors).toEqual([]);
  });
}));

test("a member sees the organization's connectors and no Connect button", async () => {
  await Effect.runPromise(visitConnectors("member"));
}, TIMEOUT);

test("an owner connects GitHub and GitHub Pages one after another on one screen, through the organization's server", async () => {
  await Effect.runPromise(visitConnectors("sign-in"));
}, TIMEOUT);

test.skipIf(!ORGANIZATION_DEPENDENCY_ADD_ENABLED)("an owner adds an indexed connector and reaches its sign-in after deployment", async () => {
  await Effect.runPromise(visitConnectors("add"));
}, TIMEOUT);

test("an owner sees the lockfile blocker without being offered an installation", async () => {
  await Effect.runPromise(visitConnectors("install-blocked"));
}, TIMEOUT);
