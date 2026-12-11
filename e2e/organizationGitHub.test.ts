import { convexSiteUrl, convexUrl } from "@jive-sh/server-client";
import { expect, test } from "bun:test";
import { Effect } from "effect";
import { inBrowser, openWebsiteInBrowser } from "./support/browser";
import { chooseGitHub, fixtureGitHubGroup, publicIndex, startGitHubSignIn } from "./support/connectorGroups";
import { setForeground } from "./support/foreground";
import { serveWebsite } from "./support/website";

test("GitHub account approval and disconnect stay scoped to eligible owners", async () => {
  await Effect.runPromise(Effect.scoped(Effect.gen(function* () {
    const { origin } = yield* serveWebsite();
    const { page, pageErrors } = yield* openWebsiteInBrowser({
      origin, productionServerUrl: convexUrl, localServerUrl: origin,
      productionSiteUrl: convexSiteUrl, localSiteUrl: origin,
    });
    let role: "owner" | "member" = "owner";
    let connected = false;
    let polls = 0;
    let approved = false;
    let disconnected = 0;
    let issued = 0;
    let accountOffline = false;
    let pollOffline = false;
    let sessionEnded = false;
    const pollFailed = Promise.withResolvers<void>();
    const name = "fixture-org";
    const expiresAt = Date.now() + 90_000;
    const waiting = (pollAfterMs: number) => ({ status: "waiting", requestId: "private-device-request",
      step: { kind: "device-code", userCode: "TEST-CODE", verificationUrl: "https://github.com/login/device", expiresAt, pollAfterMs } });
    yield* inBrowser("serve only fixture responses", () => page.route("**/*", async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin === origin) return await route.continue();
      if (url.origin !== convexUrl && url.origin !== convexSiteUrl) return await route.abort();
      const headers = { "access-control-allow-origin": origin, "access-control-allow-headers": "*" };
      if (request.method() === "OPTIONS") return await route.fulfill({ status: 204, headers });
      const body = request.postDataJSON() as { path?: string; args?: Array<Record<string, unknown>> } | null;
      const args = body?.args?.[0];
      let value: unknown;
      switch (body?.path?.replace(".js:", ":")) {
        case "sessions:renew":
          value = { username: "fixture-account", sessionExpiresAt: Date.now() + 60_000 };
          break;
        case "accounts:me":
          if (accountOffline) return await route.abort();
          if (sessionEnded) { value = null; break; }
          value = { username: "test-account", createdAt: 0, passkeys: [] };
          break;
        case "accounts:preferences":
          value = {};
          break;
        case "organizations:list":
          value = [{ name, codeRepositories: [], convexServer: { hosting: "managed", url: convexUrl } }];
          break;
        case "organizations:accessToken":
          value = { token: "fixture-org-access", expiresAt: Date.now() + 60_000 };
          break;
        case "connectors:request":
          value = { warning: "Can write repositories." };
          break;
        case "connectors:groups":
          value = fixtureGitHubGroup({ connected, owner: role === "owner" });
          break;
        case "organizationMemberships:list":
          value = { role, users: [{ username: "test-account", role, you: true }] };
          break;
        case "packageIndex:list":
          value = publicIndex(args?.kind);
          break;
        case "connectors:startSignIn":
          expect(role).toBe("owner");
          expect(args).toEqual({ mount: "github", inputs: {}, requested: [{ provider: "git-host", resourceType: "repository" }] });
          ++issued;
          value = waiting(50);
          break;
        case "connectors:pollSignIn":
          expect(args).toEqual({ mount: "github", requestId: "private-device-request" });
          polls++;
          if (pollOffline) {
            pollOffline = false;
            pollFailed.resolve();
            return await route.abort();
          }
          if (sessionEnded) {
            value = { status: "refused", reason: "The session token opens no live session. Sign in again." };
            break;
          }
          if (approved) connected = true;
          value = approved ? { status: "completed", step: { kind: "done", connectionId: "fixture-connection" } } : waiting(900);
          break;
        case "connectors:disconnect":
          expect(role).toBe("owner");
          expect(args).toEqual({ connectionId: "fixture-connection" });
          disconnected++;
          connected = false;
          value = { status: "disconnected" };
          break;
        default:
          return await route.abort();
      }
      await route.fulfill({ status: 200, headers, json: { status: "success", value, logLines: [] } });
    }));
    yield* inBrowser("set the fixture session", () => page.addInitScript(() => sessionStorage.setItem("jive.session.token", "fixture-session")));
    const returnToPage = () => inBrowser("return to the browser tab", async () => {
      await setForeground(page, false);
      await setForeground(page, true);
    });
    const connect = page.getByRole("button", { name: "Sign in to GitHub", exact: true });
    const disconnect = page.getByRole("button", { name: "Disconnect GitHub", exact: true });
    yield* inBrowser("open the owner connector", () => page.goto(origin + "/organizations?name=" + name));
    {
      yield* inBrowser("open GitHub", () => chooseGitHub(page));
      yield* inBrowser("start GitHub sign-in", () => startGitHubSignIn(page));
      yield* inBrowser("show the GitHub code", () => page.getByText("TEST-CODE", { exact: true }).waitFor());
      expect(yield* inBrowser("keep the request ID off-screen", () => page.getByText("private-device-request", { exact: true }).count())).toBe(0);
      yield* inBrowser("copy the GitHub code", () => page.getByRole("button", { name: "Copy code", exact: true }).click());
      yield* inBrowser("show the copy state", () => page.getByText("Copied", { exact: true }).waitFor());
      expect(yield* inBrowser("read the clipboard", () => page.evaluate(() => navigator.clipboard.readText()))).toBe("TEST-CODE");
      yield* inBrowser("serve the GitHub device page locally", () => page.context().route("https://github.com/login/device", (route) => route.fulfill({ body: "GitHub fixture" })));
      yield* inBrowser("open GitHub", async () => {
        const opened = page.context().waitForEvent("page");
        await page.getByRole("button", { name: "Open GitHub", exact: true }).click();
        const popup = await opened;
        await popup.waitForURL("https://github.com/login/device");
        await popup.close();
      });
      yield* inBrowser("wait for a pending poll", async () => {
        const until = Date.now() + 5000;
        while (!polls && Date.now() < until) await Bun.sleep(20);
        expect(polls).toBeGreaterThan(0);
      });
      accountOffline = true;
      yield* returnToPage();
      const offline = page.getByText("Offline", { exact: true });
      yield* inBrowser("show the foreground check's offline label and keep the code", async () => {
        await offline.waitFor();
        expect(await page.getByText("TEST-CODE", { exact: true }).isVisible()).toBe(true);
      });

      accountOffline = false;
      pollOffline = true;
      yield* returnToPage();
      yield* inBrowser("try polling immediately on return and retain the code after failure", async () => {
        await pollFailed.promise;
        await offline.waitFor({ state: "detached" });
        await page.getByText("TEST-CODE", { exact: true }).waitFor();
      });
      approved = true;
    }
    yield* inBrowser("show the owner's disconnect action", () => disconnect.waitFor());
    expect(issued).toBe(1);
    role = "member";
    yield* inBrowser("open the connected row as a member", async () => { await page.reload(); await chooseGitHub(page); });
    yield* inBrowser("read connector membership before checking buttons", () => page.getByText("fixture-account · Connected", { exact: true }).waitFor());
    expect(yield* inBrowser("no member controls", () => connect.or(disconnect).count())).toBe(0);
    role = "owner";
    yield* inBrowser("restore the owner", async () => { await page.reload(); await chooseGitHub(page); });
    yield* inBrowser("open the disconnect confirmation", () => disconnect.click());
    yield* inBrowser("disconnect", () => page.getByRole("button", { name: "Confirm disconnect GitHub", exact: true }).click());
    yield* inBrowser("show the updated row", () => disconnect.waitFor({ state: "detached" }));
    expect(disconnected).toBe(1);
    {
      approved = false;
      yield* inBrowser("start a new device request for the session-expiry check", async () => { await startGitHubSignIn(page); });
      yield* inBrowser("show the new code", () => page.getByText("TEST-CODE", { exact: true }).waitFor());
      sessionEnded = true;
      yield* returnToPage();
      yield* inBrowser("return to sign-in when foreground validation finds an ended session", async () => {
        await page.getByRole("button", { name: "Sign in", exact: true }).waitFor();
        await page.waitForFunction(() => sessionStorage.getItem("jive.session.token") === null);
        expect(await page.getByRole("tab").count()).toBe(0);
        expect(await page.getByText("TEST-CODE", { exact: true }).count()).toBe(0);
      });
    }
    expect(pageErrors).toEqual([]);
  })));
}, 45_000);

test.each(["recorded", "lost response", "interrupted setup"])("self-hosted repository verification: %s", async scenario => {
  await Effect.runPromise(Effect.scoped(Effect.gen(function* () {
    const { origin } = yield* serveWebsite();
    const { page } = yield* openWebsiteInBrowser({
      origin, productionServerUrl: convexUrl, localServerUrl: origin,
      productionSiteUrl: convexSiteUrl, localSiteUrl: origin,
    });
    const name = "fixture-selfhost";
    const organization = { name, codeRepositories: [], convexServer: { hosting: "selfHosted", url: "https://example.invalid" } };
    const sessionToken = "fixture-session";
    let created = false;
    let chosen = false;
    let starts = 0;
    let allowRecording = false;
    const lost = Promise.withResolvers<void>();
    const polling = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    yield* inBrowser("verify against fixture GitHub responses", async () => {
      await page.route("**/*", async route => {
        const req = route.request();
        const url = new URL(req.url());
        if (url.origin === origin) return await route.continue();
        if (url.origin !== convexUrl && url.origin !== convexSiteUrl) return await route.abort();
        const headers = { "access-control-allow-origin": origin, "access-control-allow-headers": "*" };
        if (req.method() === "OPTIONS") return await route.fulfill({ status: 204, headers });
        const body = req.postDataJSON();
        let value: unknown;
        switch (body?.path?.replace(".js:", ":")) {
          case "sessions:renew": value = { username: "fixture", sessionExpiresAt: Date.now() + 60_000 }; break;
          case "accounts:me": value = { username: "fixture", createdAt: 0, passkeys: [] }; break;
          case "accounts:preferences": value = {}; break;
          case "organizationMemberships:list": value = { role: "owner", users: [] }; break;
          case "organizations:list": value = created ? [organization] : []; break;
          case "organizations:create": created = true; value = organization; break;
          case "organizations:requiredResources":
            value = [{ name: "infrastructureRepository", label: "Infrastructure repository", provider: "git-host", type: "repository", chosen }];
            break;
          case "organizations:startSelfHostedRepositoryProof":
            expect(body.args[0]).toEqual({ sessionToken, name, resource: "infrastructureRepository", owner: "fixture", repository: "infra" });
            starts++;
            value = starts === 1 ? { status: "refused", reason: "Access denied" }
              : { status: "started", proofId: "fixture-proof", verificationUrl: "https://github.com/login/device", userCode: "FIXT-CODE", expiresAt: Date.now() + 60000, intervalMs: 1000 };
            break;
          case "organizations:pollSelfHostedRepositoryProof":
            expect(body.args[0]).toEqual({ sessionToken, proofId: "fixture-proof" });
            if (scenario === "recorded" && !allowRecording) {
              polling.resolve();
              await release.promise;
              value = { status: "pending", intervalMs: 1000 };
              break;
            }
            if (allowRecording) {
              chosen = true;
              if (scenario === "lost response") { await route.abort(); lost.resolve(); return; }
              value = { status: "recorded", repository: { owner: "fixture", name: "infra" } };
            } else value = { status: "pending", intervalMs: 1000 };
            break;
          default: return await route.abort();
        }
        await route.fulfill({ headers, json: { status: "success", value, logLines: [] } });
      });
      await page.addInitScript(token => sessionStorage.setItem("jive.session.token", token), sessionToken);
      await page.goto(origin + "/organizations/new");
      let form = page.getByRole("group", { name: "New organization", exact: true });
      const button = (name: string) => form.getByRole("button", { name, exact: true });
      await form.getByLabel("Name", { exact: true }).fill(name);
      await form.getByRole("radio", { name: "Self-hosted" }).click();
      await form.getByLabel("Server address").fill(organization.convexServer.url);
      await form.getByLabel("Admin key").fill("fixture-admin-key");
      await button("Create").click();
      await form.getByLabel("GitHub repository").fill("fixture/infra");
      expect(await button("Set up later").count()).toBe(0);
      await button("Verify repository").click();
      await form.getByText("Access denied").waitFor();
      await button("Retry").click();
      await button("Back").click();
      await button("Verify repository").click();
      await button("Copy code").click();
      await button("Copied").waitFor();
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("FIXT-CODE");
      expect(new URL(page.url()).pathname).toBe("/organizations/new");
      if (scenario === "interrupted setup") {
        await page.goto(origin + "/organizations?name=" + name);
        form = page.getByRole("group", { name: "Required resources", exact: true });
        await form.getByLabel("GitHub repository").fill("fixture/infra");
        await button("Verify repository").click();
        await form.getByText("FIXT-CODE", { exact: true }).waitFor();
      }
      if (scenario === "recorded") {
        await polling.promise;
        expect(await button("Back").isDisabled()).toBe(true);
        expect(await form.getByLabel("GitHub repository").isEditable()).toBe(false);
        release.resolve();
        await button("Back").click({ trial: true });
      }
      allowRecording = true;
      if (scenario === "lost response") {
        await lost.promise;
        await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      }
      if (scenario === "interrupted setup") await form.waitFor({ state: "detached" });
      await page.waitForURL(origin + "/organizations?name=" + name);
    });
  })));
}, 45_000);
