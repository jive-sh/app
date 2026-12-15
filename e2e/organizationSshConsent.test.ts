import { convexSiteUrl, convexUrl } from "@jive-sh/server-client";
import { expect, test } from "bun:test";
import { Effect, Schema } from "effect";
import type { ConnectorSignInResult } from "../src/connectorSignIn";
import { inBrowser, openWebsiteInBrowser } from "./support/browser";
import { publicIndex } from "./support/connectorGroups";
import { serveWebsite } from "./support/website";

const organization = "studio";
const mount = "studioSource";
const repository = { provider: "git-host", resourceType: "repository" };
const approval = "Allow Jive to read and add SSH authentication and signing keys on my Forge account";
const choice = { name: "registerOrganizationSshKey", input: { _tag: "Choice", options: ["No", approval] } };
const connectionId = mount + ":primary";
const isCall = Schema.is(Schema.Struct({ path: Schema.String, args: Schema.Array(Schema.Unknown) }));
const isIndex = Schema.is(Schema.Struct({ kind: Schema.String }));

test.each([
  { scenario: "new connection" },
  { scenario: "required repository" },
  { scenario: "existing account" },
  { scenario: "owner change" },
  { scenario: "missing host approval" },
  { scenario: "legacy deployment" },
])("organization SSH consent for $scenario", async ({ scenario }) => {
  await Effect.runPromise(Effect.scoped(Effect.gen(function* () {
    const { origin } = yield* serveWebsite();
    const { page, pageErrors } = yield* openWebsiteInBrowser({
      origin, productionServerUrl: convexUrl, localServerUrl: origin, productionSiteUrl: convexSiteUrl, localSiteUrl: origin,
    });
    const setup = scenario === "required repository";
    const legacy = scenario === "legacy deployment";
    const warnings: unknown[] = [];
    const starts: unknown[] = [];
    const polls: unknown[] = [];
    const listings: unknown[] = [];
    let owner = true;
    const reconnect = scenario === "existing account";
    let connected = reconnect;
    let replaced = false;
    let answer: ConnectorSignInResult | undefined;
    const pending = () => ({
      status: "waiting", requestId: `private-request-${starts.length}`,
      step: { kind: "device-code", userCode: "CODE-4321", verificationUrl: "https://forge.invalid/device",
        expiresAt: Date.now() + 60_000, pollAfterMs: 200 },
    });

    yield* inBrowser("serve the organization and a Git host with an unrelated mount name", async () => {
      await page.setViewportSize({ width: 360, height: 740 });
      await page.route("**/*", async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        if (url.origin === origin) return await route.continue();
        if (url.origin !== convexUrl && url.origin !== convexSiteUrl) return await route.abort();
        const headers = { "access-control-allow-origin": origin, "access-control-allow-headers": "*" };
        if (request.method() === "OPTIONS") return await route.fulfill({ status: 204, headers });
        if (url.pathname === "/device-check-in") return await route.fulfill({ headers, json: { status: "recorded" } });
        const body: unknown = request.postDataJSON();
        if (!isCall(body)) return await route.abort();
        const args = body.args[0];
        let value: unknown;
        switch (body.path.replace(".js:", ":")) {
          case "sessions:renew": value = { username: "owner", sessionExpiresAt: Date.now() + 60_000 }; break;
          case "accounts:me": value = { username: "owner", createdAt: 0, passkeys: [] }; break;
          case "accounts:preferences": value = {}; break;
          case "organizations:list":
            value = [{ name: organization, codeRepositories: [], convexServer: { hosting: "managed", url: convexUrl } }];
            break;
          case "organizations:accessToken": value = { token: "fixture-access", expiresAt: Date.now() + 60_000 }; break;
          case "organizationMemberships:list": value = { role: owner ? "owner" : "member", users: [] }; break;
          case "organizations:requiredResources":
            value = setup ? [{ name: "infra", provider: "git-host", type: "repository", label: "Infrastructure repository", chosen: false }] : [];
            break;
          case "packageIndex:list": value = publicIndex(isIndex(args) ? args.kind : "connector", []); break;
          case "connectors:groups":
            // Deliberately leave canConnect stale when the live membership changes.
            value = { canConnect: true, categories: [{ kind: "git-host", name: "Git host", connectors: [{
              mount, system: "forge", name: "Forge", connectHosts: ["app"], resourceTypes: ["repository"],
              offers: [{ ...repository, label: "Repositories", description: "Git repositories", permissions: ["read"] }],
              connect: { inputs: legacy ? [] : [choice], steps: [{ kind: "device-code" }, { kind: "done" }] },
              connections: connected ? [{
                connectionId: replaced ? mount + ":other" : connectionId, accountName: replaced ? "other-bot" : "studio-bot",
                enabled: [repository], resources: null,
              }] : [],
            }] }] };
            break;
          case "connectors:request": warnings.push(args); value = { warning: "Read repositories on Forge." }; break;
          case "connectors:startSignIn":
            starts.push(args);
            answer = undefined;
            value = scenario === "missing host approval" ? { status: "completed", step: { kind: "done", connectionId } } : pending();
            break;
          case "connectors:pollSignIn": polls.push(args); value = answer ?? pending(); break;
          case "connectors:repositoryChoices":
            listings.push(args);
            value = { status: "listed", repositories: [{ id: "stable", name: "studio/infra", defaultBranch: "main" }] };
            break;
          default: return await route.abort();
        }
        await route.fulfill({ headers, json: { status: "success", value, logLines: [] } });
      });
      await page.addInitScript(() => sessionStorage.setItem("jive.session.token", "fixture-session"));
      await page.goto(origin + "/organizations?name=" + organization);
    });

    const button = (name: string) => page.getByRole("button", { name, exact: true });
    const consent = page.getByRole("checkbox", { name: approval, exact: true });
    const code = page.getByText("CODE-4321", { exact: true });
    const ordinary = { mount, requested: [repository], inputs: {} };
    const optedIn = {
      ...ordinary, inputs: { registerOrganizationSshKey: approval },
      ...(reconnect ? { expectedConnectionId: connectionId } : {}),
    };
    const recipient = reconnect ? "Only the selected Forge account" : "The Forge account you approve";
    const submit = async () => {
      await consent.click();
      await button("Connect Forge").click();
      await code.waitFor();
      expect(starts.at(-1)).toEqual(optedIn);
      await page.getByText(new RegExp(`Approve on the Forge account .*${recipient} receives studio’s public key`)).waitFor();
      expect(await page.getByText(/private-request-|fixture-access|fixture-session/).count()).toBe(0);
    };
    yield* inBrowser("choose only repositories", async () => {
      if (setup) await button("Connect Forge").click();
      else {
        await button(`Open Forge, ${connected ? "Connected" : "Not connected"}`).click();
        await page.getByRole("checkbox", { name: "Repositories", exact: true }).click();
        await button(connected ? "Create new token" : "Sign in to Forge").click();
      }
      if (legacy) {
        await code.waitFor();
        await page.getByText("This connection can’t register studio’s SSH key.").waitFor();
        expect(await consent.count()).toBe(0);
        expect(starts).toEqual([ordinary]);
        return;
      }
      await page.getByText("Read repositories on Forge.", { exact: true }).waitFor();
      expect(warnings.at(-1)).toEqual({ mount, requested: [repository] });
      await page.getByText("Register studio’s SSH key", { exact: true }).waitFor();
      await page.getByText(new RegExp(`${recipient} receives studio’s public key for SSH authentication and commit signing`)).waitFor();
      expect(await consent.getAttribute("aria-checked")).toBe("false");
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      expect(starts).toEqual([]);
    });
    if (scenario === "owner change") {
      yield* inBrowser("discard consent on demotion and refuse a replaced session", async () => {
        await consent.click();
        owner = false;
        await page.evaluate(() => window.dispatchEvent(new Event("focus")));
        await page.getByText("Owners only", { exact: true }).waitFor();
        expect(await consent.count()).toBe(0);
        owner = true;
        await page.evaluate(() => window.dispatchEvent(new Event("focus")));
        expect(await consent.getAttribute("aria-checked")).toBe("false");
        await consent.click();
        await page.evaluate(() => sessionStorage.setItem("jive.session.token", "replaced-session"));
        await button("Connect Forge").click();
        await page.getByText("Session changed. Start again.").waitFor();
        expect(starts).toEqual([]);
      });
    } else if (scenario === "missing host approval") {
      yield* inBrowser("reject an immediate completion without the host step", async () => {
        await consent.click();
        await button("Connect Forge").click();
        await page.getByText("Host approval unconfirmed. Start again.").waitFor();
        expect(await consent.getAttribute("aria-checked")).toBe("false");
        expect(starts).toEqual([optedIn]);
        expect(polls).toEqual([]);
      });
    } else if (setup) {
      yield* inBrowser("wait for approved registration before listing repositories", async () => {
        await submit();
        expect(listings).toEqual([]);
        connected = true;
        answer = { status: "completed", step: { kind: "done", connectionId } };
        await button("Repository").click();
        await button("studio/infra").waitFor();
        expect(listings).toEqual([{ resource: "infra", connection: connectionId }]);
        expect(starts).toEqual([optedIn]);
      });
    } else if (scenario === "existing account") {
      yield* inBrowser("a different account never silently replaces the selection", async () => {
        await page.getByText("Selected Forge account · studio-bot", { exact: true }).waitFor();
        await button("Connect without registering").click();
        await code.waitFor();
        expect(starts).toEqual([ordinary]);
        answer = { status: "refused", reason: "denied" };
        await page.getByText("Approval declined", { exact: true }).waitFor();
        await submit();
        answer = { status: "refused", reason: "The selected connector account did not match." };
        await page.getByText("Different Forge account. Start again with the selected account.").waitFor();
        expect(await consent.getAttribute("aria-checked")).toBe("false");
        expect(polls.at(-1)).toEqual({ mount, requestId: "private-request-2" });
        await submit();
        answer = { status: "completed", step: { kind: "done", connectionId: mount + ":other" } };
        await page.getByText("Different account approved. Check studio’s key on Forge.").waitFor();
        expect(await consent.getAttribute("aria-checked")).toBe("false");
        await consent.click();
        replaced = true;
        await page.evaluate(() => window.dispatchEvent(new Event("focus")));
        await page.getByText("Account changed. Choose an account.").waitFor();
        expect(await consent.count()).toBe(0);
        const other = page.getByRole("radio", { name: "other-bot", exact: true });
        expect(await other.getAttribute("aria-checked")).toBe("false");
        await other.click();
        await page.getByText("other-bot · Connected", { exact: true }).waitFor();
        expect(starts).toEqual([ordinary, optedIn, optedIn]);
      });
    } else if (!legacy) {
      yield* inBrowser("decline, retry with fresh consent and distinguish partial registration from sign-in", async () => {
        await button("Connect without registering").click();
        await code.waitFor();
        expect(starts).toEqual([ordinary]);
        answer = { status: "refused", reason: "Forge authorization was declined." };
        await page.getByText("Approval declined", { exact: true }).waitFor();
        await submit();
        answer = { status: "refused", reason: "denied" };
        await page.getByText("Approval declined", { exact: true }).waitFor();
        expect(await consent.getAttribute("aria-checked")).toBe("false");
        await submit();
        connected = true;
        await page.evaluate(() => window.dispatchEvent(new Event("focus")));
        await page.getByText("Connected", { exact: true }).waitFor();
        answer = { status: "refused", reason: "Connected, but organization SSH registration could not be confirmed." };
        await page.getByText(/Connected. SSH registration unconfirmed/).waitFor();
        expect(await consent.getAttribute("aria-checked")).toBe("false");
        expect(starts).toEqual([ordinary, optedIn, optedIn]);
        expect(polls).toContainEqual({ mount, requestId: "private-request-3" });
        await button("Cancel").click();
        await page.getByText("studio-bot · Connected", { exact: true }).waitFor();
      });
    }
    expect(pageErrors).toEqual([]);
  })));
}, 45_000);
