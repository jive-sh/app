import { convexSiteUrl, convexUrl } from "@jive-sh/server-client";
import { expect, test } from "bun:test";
import { Effect } from "effect";
import { mkdirSync } from "node:fs";
import { inBrowser, openWebsiteInBrowser } from "./support/browser";
import { serveWebsite } from "./support/website";

const DEAD_SESSION = "The session token opens no live session. Sign in again.";
const organization = "private-organization";
const paths = [
  { name: "linked devices", path: "/", shown: "Linked Devices" },
  { name: "keychain", path: "/keychain", shown: "Keychain" },
  { name: "preferences", path: "/preferences", shown: "Preferences" },
  { name: "profile", path: "/profile", shown: "Git username" },
  { name: "connectors", path: `/organizations?name=${organization}`, shown: "Connectors" },
  { name: "workflows", path: `/organizations?name=${organization}&tab=workflows`, shown: "Workflows" },
  { name: "billing", path: `/organizations?name=${organization}&tab=billing`, shown: "Billing" },
  { name: "users", path: `/organizations?name=${organization}&tab=users`, shown: "Users" },
  { name: "form", path: "/organizations/new", shown: "Name" },
  { name: "approval", path: "/login?request=fixture-request", shown: "Refuse" },
  { name: "background", path: "/keychain", shown: "Keychain" },
  { name: "request", path: "/login?request=fixture-request", shown: "Refuse" },
  { name: "connector", path: `/organizations?name=${organization}`, shown: "Connect" },
  { name: "navigate", path: "/preferences", shown: "Preferences" },
  { name: "offline", path: "/preferences", shown: "Preferences" },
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
    const validating = Promise.withResolvers<void>();
    const validation = Promise.withResolvers<void>();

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
        const body = request.postDataJSON() as { path?: string } | null;
        let value: unknown;
        switch (body?.path?.replace(".js:", ":")) {
          case "accounts:me":
            if (offline) return await route.abort();
            if (expired) { validating.resolve(); await validation.promise; }
            value = expired ? null : { username: "private-account", createdAt: 0, passkeys: [] };
            break;
          case "accounts:gitIdentity":
            value = { gitUsername: "private-git-author", gitEmail: "private@example.com" };
            break;
          case "linkedDevices:list":
            value = { activeWithinMs: 300_000, devices: [] };
            break;
          case "keychain:list":
            value = { sshPublicKey: "fixture-public-key", passkeys: [] };
            break;
          case "organizations:list":
            value = name === "no organizations" ? [] : [{ name: organization, codeRepositories: [] }];
            break;
          case "organizations:connectors":
            value = [{ kind: "github", state: "notConnected", resources: { repositories: [] } }];
            break;
          case "connections:connectable":
            value = { organizations: [organization] };
            break;
          case "connections:startGitHub":
            value = { status: "refused", reason: DEAD_SESSION };
            break;
          case "organizations:workflows":
            value = { status: "read", workflows: [] };
            break;
          case "organizations:billing":
            value = { hosting: "none" };
            break;
          case "organizationMemberships:list":
            value = { role: "owner", users: [{ username: "private-account", role: "owner", you: true }] };
            break;
          case "signInRequests:describe":
            value = { status: "pending", expiresAt: Date.now() + 60_000, callers: [] };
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
      if (name === "form") yield* inBrowser("type part of a new organization", () => page.getByLabel("Name", { exact: true }).fill("private-draft"));

      if (name === "request") {
        yield* inBrowser("refuse after the server expires the session", () => page.getByRole("button", { name: "Refuse", exact: true }).click());
      } else if (name === "connector") {
        yield* inBrowser("start GitHub sign-in after the session expires", () => page.getByRole("button", { name: "Connect GitHub", exact: true }).click());
      } else if (name === "offline") {
        offline = true;
        yield* inBrowser("focus offline", () => page.evaluate(() => window.dispatchEvent(new Event("focus"))));
        yield* inBrowser("show Retry", () => page.getByRole("button", { name: "Retry", exact: true }).waitFor());
        expect(yield* inBrowser("retain the token offline", () => page.evaluate(() => sessionStorage.getItem("jive.session.token")))).toBe("dead-session-fixture");
        expect(yield* inBrowser("hide account tabs offline", () => page.getByRole("tab", { name: "Account", exact: true }).isVisible())).toBe(false);
        offline = false;
        yield* inBrowser("retry", () => page.getByRole("button", { name: "Retry", exact: true }).click());
        yield* inBrowser("restore Preferences", () => page.getByRole("tab", { name: "Preferences", exact: true }).waitFor());
        return;
      } else {
        expired = true;
        if (name === "navigate") {
          yield* inBrowser("open another account page", () => page.getByRole("tab", { name: "Keychain", exact: true }).click());
        } else {
          yield* inBrowser("come to the front", () => page.evaluate((background) => {
            if (background) {
              Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
              document.dispatchEvent(new Event("visibilitychange"));
              Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
              document.dispatchEvent(new Event("visibilitychange"));
            } else window.dispatchEvent(new Event("focus"));
          }, name === "background"));
        }
        yield* inBrowser("wait for the next account answer to be pending", () => validating.promise);
        yield* inBrowser("hide private content until the answer", async () => {
          if (shown === "Name") await page.getByLabel("Name", { exact: true }).waitFor({ state: "hidden" });
          else await page.getByText(shown, { exact: true }).first().waitFor({ state: "hidden" });
        });
        validation.resolve();
      }
      yield* inBrowser("show only sign-in", async () => {
        await page.getByRole("button", { name: "Sign in", exact: true }).waitFor();
        await page.waitForFunction(() => sessionStorage.getItem("jive.session.token") === null);
        expect(await page.getByRole("tab").count()).toBe(0);
        expect(await page.getByText("Signed out", { exact: true }).count()).toBe(0);
        expect(await page.locator("body").innerText()).not.toContain("private-");
        expect(await page.getByRole("heading", { name: "Approve Sign-In?", exact: true }).count()).toBe(0);
        await page.screenshot({ path: `.e2e/layout/session-ended-${name.replaceAll(" ", "-")}.png` });
      });
      expect(pageErrors).toEqual([]);
    } finally {
      validation.resolve();
    }
  })));
}, 30_000);
