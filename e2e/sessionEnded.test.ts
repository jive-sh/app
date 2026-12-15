import { convexSiteUrl, convexUrl } from "@jive-sh/server-client";
import { expect, test } from "bun:test";
import { Effect } from "effect";
import { mkdirSync } from "node:fs";
import { inBrowser, openWebsiteInBrowser } from "./support/browser";
import { chooseGitHub, fixtureGitHubGroup, publicIndex, startGitHubSignIn } from "./support/connectorGroups";
import { setForeground } from "./support/foreground";
import { serveWebsite } from "./support/website";

const DEAD_SESSION = "The session token opens no live session. Sign in again.";
const organization = "private-organization";
const paths = [
  { name: "linked devices", path: "/", shown: "Sessions" },
  { name: "keychain", path: "/keychain", shown: "private-passkey" },
  { name: "preferences", path: "/preferences", shown: "Preferences" },
  { name: "profile", path: "/profile", shown: "private-account" },
  { name: "connectors", path: `/organizations?name=${organization}`, shown: "Connectors" },
  { name: "workflows", path: `/organizations?name=${organization}&tab=workflows`, shown: "Workflows" },
  { name: "billing", path: `/organizations?name=${organization}&tab=billing`, shown: "Billing" },
  { name: "users", path: `/organizations?name=${organization}&tab=users`, shown: "Users" },
  { name: "form", path: "/organizations/new", shown: "Name" },
  { name: "approval", path: "/login?request=fixture-request", shown: "Refuse" },
  { name: "background", path: "/keychain", shown: "private-passkey" },
  { name: "request", path: "/login?request=fixture-request", shown: "Refuse" },
  { name: "connector", path: `/organizations?name=${organization}`, shown: "Connectors" },
  { name: "navigate", path: "/preferences", shown: "Preferences" },
  { name: "offline form", path: "/organizations/new", shown: "Name" },
  { name: "offline approval", path: "/login?request=fixture-request", shown: "Refuse" },
  { name: "no organizations", path: "/organizations", shown: "Name" },
  { name: "signed out", path: "/", shown: "Sign in" },
] as const;

test.each(paths)("$name: the session controls whether its screen is shown", async ({ name, path, shown }) => {
  await Effect.runPromise(Effect.scoped(Effect.gen(function* () {
    const { origin } = yield* serveWebsite();
    const { page, pageErrors } = yield* openWebsiteInBrowser({ origin, productionServerUrl: convexUrl, localServerUrl: origin, productionSiteUrl: convexSiteUrl, localSiteUrl: origin });
    mkdirSync(".e2e/layout", { recursive: true });
    let expired = false;
    let offline = false;
    let accountReads = 0;
    const validating = Promise.withResolvers<void>();
    const validation = Promise.withResolvers<void>();
    const returnToPage = () => inBrowser("return to the foreground", async () => {
      await setForeground(page, false);
      await setForeground(page, true);
    });

    yield* inBrowser("use a phone viewport and the fixture server", async () => {
      await page.setViewportSize({ width: 360, height: 640 });
      await page.route("**/*", async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        if (url.origin === origin) return await route.continue();
        if (url.origin !== convexUrl && url.origin !== convexSiteUrl) return await route.abort();
        const headers = { "access-control-allow-origin": origin, "access-control-allow-headers": "*" };
        if (request.method() === "OPTIONS") return await route.fulfill({ status: 204, headers });
        if (url.pathname === "/device-check-in") return await route.fulfill({ status: 200, headers, json: { status: "recorded" } });
        const body = request.postDataJSON() as { path?: string; args?: Array<{ kind?: string }> } | null;
        let value: unknown;
        switch (body?.path?.replace(".js:", ":")) {
          case "sessions:renew":
            value = { username: "fixture-account", sessionExpiresAt: Date.now() + 60_000 };
            break;
          case "accounts:me":
            // Count one-time foreground validation, not subscriptions simulated by the route fixture.
            if (request.headers()["x-jive-fixture-subscription"] !== "true") ++accountReads;
            if (offline) return await route.abort();
            if (expired) { validating.resolve(); await validation.promise; }
            value = expired ? null : { username: "private-account", createdAt: 0, passkeys: [] };
            break;
          case "accounts:preferences":
            value = {};
            break;
          case "linkedDevices:list":
            value = { activeWithinMs: 300_000, devices: [{ deviceId: "fixture-device", name: "Fixture browser", kind: "browser", thisDevice: true, activeNow: true, signedIn: true, sessionAdmin: true }] };
            break;
          case "keychain:list":
            if (name === "navigate" && expired) {
              validating.resolve(); await validation.promise;
              return await route.fulfill({ status: 200, headers, json: { status: "error", errorData: DEAD_SESSION, errorMessage: DEAD_SESSION, logLines: [] } });
            }
            value = { passkeys: [{ passkeyId: "first", name: "private-passkey", addedAt: 0, usedByThisDevice: true }] };
            break;
          case "organizations:list":
            value = name === "no organizations" ? [] : [{ name: organization, codeRepositories: [], ...(name === "connector" ? { convexServer: { hosting: "managed", url: convexUrl } } : {}) }];
            break;
          case "organizations:requiredResources":
            value = [];
            break;
          case "organizations:accessToken":
            value = { token: "fixture-org-access", expiresAt: Date.now() + 60_000 };
            break;
          case "connectors:request":
            value = { warning: "Can write repositories." };
            break;
          case "connectors:groups":
            value = fixtureGitHubGroup({ connected: false, owner: true });
            break;
          case "packageIndex:list":
            value = publicIndex(body?.args?.[0]?.kind);
            break;
          case "connectors:startSignIn":
            value = { status: "refused", reason: DEAD_SESSION };
            break;
          case "billing:mine":
            value = { required: false, managed: { status: "comingSoon" } };
            break;
          case "organizations:billingSnapshot":
            value = { hosting: "none" };
            break;
          case "organizationMemberships:list":
            value = { role: "owner", users: [{ username: "private-account", role: "owner", you: true }] };
            break;
          case "signInRequests:describe":
            value = { status: "pending", expiresAt: Date.now() + 60_000, callers: [],
              ...(name === "offline approval" ? { machine: { name: "Fixture laptop", keyName: "fixture-machine-key", trusted: false } } : {}) };
            break;
          case "signInRequests:refuse":
            return await route.fulfill({ status: 200, headers, json: { status: "error", errorData: DEAD_SESSION, errorMessage: DEAD_SESSION, logLines: [] } });
          default:
            return await route.abort();
        }
        await route.fulfill({ status: 200, headers, json: { status: "success", value, logLines: [] } });
      });
      if (name !== "signed out") {
        // Set it once. An init script on every navigation would hide failure to forget a token.
        await page.goto(origin);
        await page.evaluate(() => sessionStorage.setItem("jive.session.token", "dead-session-fixture"));
      }
      await page.goto(origin + path);
    });

    try {
      yield* inBrowser("show its page", () => (shown === "Name" ? page.getByLabel("Name", { exact: true }) : page.getByText(shown, { exact: true }).first()).waitFor());
      if (name === "signed out" || name === "no organizations") {
        yield* inBrowser("capture the page", () => page.screenshot({ path: `.e2e/layout/session-${name.replaceAll(" ", "-")}.png` }));
        return;
      }
      if (shown === "Name") yield* inBrowser("type part of a new organization", () => page.getByLabel("Name", { exact: true }).fill("private-draft"));
      if (name === "profile") {
        yield* inBrowser("start editing the Jive username", async () => {
          await page.getByRole("button", { name: "Change username", exact: true }).click();
          await page.getByRole("textbox", { name: "New username", exact: true }).fill("private-draft");
        });
      }

      if (name === "offline form" || name === "offline approval") {
        const readsBefore = accountReads;
        const problem = page.getByText("Offline", { exact: true });
        if (name === "offline approval") {
          yield* inBrowser("start editing the machine nickname", async () => {
            await page.getByRole("checkbox", { name: "Trust this machine" }).click();
            await page.getByLabel("Nickname", { exact: true }).fill("private-approval-draft");
          });
        }
        const stillOpen = () => inBrowser("the page and its draft stay mounted", async () => {
          if (shown === "Name") {
            const name = page.getByLabel("Name", { exact: true });
            await name.waitFor();
            expect(await name.inputValue()).toBe("private-draft");
          } else {
            await page.getByRole("button", { name: "Refuse", exact: true }).waitFor();
            expect(await page.getByLabel("Nickname", { exact: true }).inputValue()).toBe("private-approval-draft");
          }
          expect(await page.evaluate(() => sessionStorage.getItem("jive.session.token"))).toBe("dead-session-fixture");
        });
        offline = true;
        yield* returnToPage();
        yield* inBrowser("see the offline label", () => problem.waitFor());
        yield* stillOpen();
        expect(accountReads).toBe(readsBefore + 1);
        offline = false;
        yield* returnToPage();
        yield* inBrowser("clear the offline label", () => problem.waitFor({ state: "detached" }));
        yield* stillOpen();
        expect(accountReads).toBe(readsBefore + 2);
      }

      if (name === "request") {
        yield* inBrowser("refuse after the server expires the session", () => page.getByRole("button", { name: "Refuse", exact: true }).click());
      } else if (name === "connector") {
        yield* inBrowser("choose the GitHub connector", () => chooseGitHub(page));
        yield* inBrowser("start GitHub sign-in after the session expires", async () => { await startGitHubSignIn(page); expired = true; validation.resolve(); });
        yield* returnToPage();
      } else {
        expired = true;
        if (name === "navigate") {
          const readsBefore = accountReads;
          yield* inBrowser("open another account page", () => page.getByRole("tab", { name: "Keychain", exact: true }).click());
          yield* inBrowser("wait for the Keychain reply", () => validating.promise);
          yield* inBrowser("keep the account tabs visible while Keychain loads", () => page.getByRole("tab", { name: "Keychain", selected: true, exact: true }).waitFor());
          expect(accountReads).toBe(readsBefore);
        } else {
          yield* returnToPage();
          yield* inBrowser("wait for the next account answer to be pending", () => validating.promise);
          yield* inBrowser("hide private content until the answer", async () => {
            if (shown === "Name") await page.getByLabel("Name", { exact: true }).waitFor({ state: "hidden" });
            else await page.getByText(shown, { exact: true }).first().waitFor({ state: "hidden" });
            if (name === "profile") await page.getByRole("textbox", { name: "New username", exact: true }).waitFor({ state: "hidden" });
          });
        }
        validation.resolve();
      }
      yield* inBrowser("show only sign-in", async () => {
        await page.getByRole("button", { name: "Sign in", exact: true }).waitFor();
        await page.waitForFunction(() => sessionStorage.getItem("jive.session.token") === null);
        expect(await page.getByRole("tab").count()).toBe(0);
        expect(await page.getByText("Signed out", { exact: true }).count()).toBe(0);
        expect(await page.locator("body").innerText()).not.toContain("private-");
        if (name === "profile") expect(await page.getByLabel("New username", { exact: true }).count()).toBe(0);
        expect(await page.getByRole("heading", { name: "Approve Sign-In?", exact: true }).count()).toBe(0);
        await page.screenshot({ path: `.e2e/layout/session-ended-${name.replaceAll(" ", "-")}.png` });
      });
      expect(pageErrors).toEqual([]);
    } finally {
      validation.resolve();
    }
  })));
}, 30_000);
