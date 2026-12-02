import { convexSiteUrl, convexUrl } from "@jive-sh/server-client";
import { expect, test } from "bun:test";
import { Effect } from "effect";
import { mkdirSync } from "node:fs";
import { chromium, devices, webkit, type Page } from "playwright";
import { inBrowser } from "./support/browser";
import { serveWebsite } from "./support/website";

const organization = "an-organization-with-a-long-name-that-still-fits-the-selector";
const longMember = "member-with-a-longer-name-that-has-to-wrap-on-a-small-screen";
const requestPath = "/login?request=layout-approval";
const widths = [360, 393, 412];
const passkey = { passkeyId: "first", name: "Google Password Manager", addedAt: 0, usedByThisDevice: true };
const now = Date.now();

async function auditText(page: Page, label: string) {
  const cropped = await page.evaluate(() => {
    const labels: string[] = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      const text = node.textContent?.trim();
      const parent = node.parentElement;
      if (!text || !parent || parent.closest("script,style,[hidden],[aria-hidden=true]")) continue;
      if (getComputedStyle(parent).visibility !== "visible") continue;
      const range = new Range();
      range.selectNodeContents(node);
      const rects = Array.from(range.getClientRects()).filter(({ width, height }) => width > 0 && height > 0);
      if (rects.length === 0) continue;
      const control = parent.closest("button,[role=button],[role=tab],[role=radio],[role=checkbox],[role=switch]");
      let left = 0;
      let right = innerWidth;
      let top = -Infinity;
      let bottom = Infinity;
      for (let element: HTMLElement | null = parent; element; element = element.parentElement) {
        const style = getComputedStyle(element);
        if (style.display === "inline" || style.display === "contents") continue;
        const area = element.getBoundingClientRect();
        if (element === control || style.overflowX === "hidden" || style.overflowX === "clip") {
          left = Math.max(left, area.left);
          right = Math.min(right, area.right);
        }
        if (element === control || style.overflowY === "clip") {
          top = Math.max(top, area.top);
          bottom = Math.min(bottom, area.bottom);
        }
      }
      if (rects.some((rect) => rect.left < left - 1 || rect.right > right + 1 || rect.top < top - 1 || rect.bottom > bottom + 1)) labels.push(text);
    }
    return labels;
  });
  expect(cropped, label).toEqual([]);
}

test.each(widths)("every screen fits its labels at %i px", async (width) => {
  await Effect.runPromise(Effect.scoped(Effect.gen(function* () {
    const { origin } = yield* serveWebsite();
    const engine = process.env.JIVE_LABEL_WEBKIT === "1" ? webkit : chromium;
    const browser = yield* Effect.acquireRelease(inBrowser("launch the browser", () => engine.launch({ headless: true })),
      (browser) => Effect.promise(() => browser.close()));

    yield* inBrowser("read the text on all app screens with a phone viewport", async () => {
      const context = await browser.newContext({ ...devices["iPhone 15"], viewport: { width, height: 915 }, deviceScaleFactor: 1 });
      const page = await context.newPage();
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      mkdirSync(".e2e/layout", { recursive: true });
      let tabStyle = "flat";
      let offline = false;
      const device = { deviceId: "browser", name: "This browser", kind: "browser", thisDevice: true, signedIn: true, activeNow: true, lastActiveAt: now, sessionStartedAt: now, sessionAdmin: true };
      const repository = { owner: "jive-sh", name: "sample-repository" };
      const capture = async (label: string) => {
        await auditText(page, label + " at " + width + " px");
        await page.screenshot({ path: ".e2e/layout/labels-" + engine.name() + "-" + width + "-" + tabStyle + "-" + label + ".png", fullPage: true });
      };
      const text = (label: string) => page.getByText(label, { exact: true }).first();
      const button = (label: string) => page.getByRole("button", { name: label, exact: true });

      await page.route("**/*", async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        if (url.origin === origin) return await route.continue();
        if (url.origin !== convexUrl && url.origin !== convexSiteUrl) return await route.abort();
        const headers = { "access-control-allow-origin": origin, "access-control-allow-headers": "*" };
        if (request.method() === "OPTIONS") return await route.fulfill({ status: 204, headers });
        if (url.pathname === "/device-check-in") return await route.fulfill({ status: 200, headers, json: { status: "recorded" } });
        const data = request.postDataJSON() as { path?: string; args?: Array<{ requestId?: string }> } | null;
        const path = data?.path?.replace(".js:", ":");
        if (offline && path === "accounts:me") return await route.abort();
        const answers: Record<string, unknown> = {
          "sessions:renew": { username: "test-account", sessionExpiresAt: now + 120_000 },
          "accounts:me": { username: "test-account", createdAt: 0, passkeys: [] },
          "accounts:gitIdentity": { gitUsername: "git-username-for-testing", gitEmail: "longer-username-with-hyphens@example.org" },
          "accounts:preferences": { tabStyle, appearance: "dark", theme: "slate" },
          "linkedDevices:list": { activeWithinMs: 300_000, devices: [device, { ...device, thisDevice: false, deviceId: "other", name: "A device with a longer name", kind: "computer", trusted: true, activeNow: false }] },
          "linkedDevices:history": [{ at: now, event: "request", outcome: "approved", programs: [["jive login"]], approvedBy: { deviceId: "browser", name: "This browser" } }],
          "keychain:list": { sshPublicKey: "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAITestingKeyTextForLabelLayout example", passkeys: [passkey, { ...passkey, passkeyId: "second", name: "A second passkey", usedByThisDevice: false }] },
          "organizations:list": [{ name: organization, codeRepositories: [repository] }],
          "organizations:connectorGroups": { canConnect: true, categories: [{ kind: "git-host", name: "Git host", packageName: "jive-abstract-connector-git-host", connectors: [{ system: "github", name: "GitHub", connectHosts: ["app"], resourceTypes: ["repository"], connections: [{ connectionId: "fixture", accountName: "test-account", resources: [{ type: "repository", id: "fixture", name: "jive-sh/sample-repository" }] }] }] }] },
          "connections:connectable": { organizations: [organization] },
          "organizations:workflows": { status: "read", workflows: [{ name: "An installed workflow", running: 7654, waiting: 12, ends: [{ name: "Completed", count: 72 }] }] },
          "organizations:billing": { hosting: "managed", usage: { status: "measured", complete: true, monthEndsAt: now, lines: [{ label: "Query and mutation compute", unit: "GB-hours", value: 123456 }, { label: "Data egress", unit: "GB", value: 0 }], prices: { plan: "Professional", readOn: "2026-12-02", url: "https://www.convex.dev/pricing" } } },
          "organizationMemberships:list": { role: "owner", users: [{ username: "test-account", role: "owner", you: true }, { username: longMember, role: "member", you: false }] },
          "workflows:list": { collectedAt: now, workflows: [{ name: "jive-agentic-workflow-with-a-much-longer-package-name-for-the-small-screen", description: "A published workflow that inspects its inputs and prepares a report.", version: "1.2.3", publishedAt: now, repositoryUrl: "https://github.com/jive-sh/app", npmUrl: "https://npmjs.com/package/example" }] },
          "feedback:listPosts": { page: [], isDone: true, continueCursor: "" },
          "signInRequests:describe": data?.args?.[0]?.requestId === "expired" ? null : { status: "pending", expiresAt: now + 60_000, callers: [{ programs: ["jive login"] }], machine: { name: "Layout laptop", keyName: "fixture-machine-key", trusted: false } },
          "signInRequests:refuse": null,
        };
        if (!path || !(path in answers)) return await route.abort();
        await route.fulfill({ status: 200, headers, json: { status: "success", value: answers[path], logLines: [] } });
      });

      await page.goto(origin);
      await button("Create an account").waitFor();
      await button("Sign in").waitFor();
      await capture("signed-out");
      await page.goto(origin + requestPath + "&approval=layout-fixture");
      await button("Approve").waitFor();
      await capture("requester");
      await page.evaluate(() => sessionStorage.setItem("jive.session.token", "label-layout-fixture"));
      const orgPath = "/organizations?name=" + organization;
      const pages = [
        { path: "/", shown: "This device", label: "sessions" },
        { path: "/keychain", shown: "Add a passkey", label: "keychain" },
        { path: "/preferences", shown: "Appearance", label: "preferences" },
        { path: "/profile", shown: "Git email", label: "profile" },
        { path: orgPath, shown: "Disconnect", label: "connectors" },
        { path: orgPath + "&tab=workflows", shown: "An installed workflow", label: "workflows" },
        { path: orgPath + "&tab=billing", shown: "Query and mutation compute", label: "billing" },
        { path: orgPath + "&tab=users", shown: "Add", label: "users" },
        { path: "/organizations/new", shown: "Create", label: "new-organization" },
        { path: "/community", shown: "Repository", label: "community" },
        { path: "/community/feedback", shown: "New post", label: "feedback" },
        { path: requestPath, shown: "Refuse", label: "approval" },
        { path: "/login?request=expired", shown: "Expired", label: "expired" },
      ];
      for (const style of ["flat", "boxed"]) {
        tabStyle = style;
        for (const { path, shown, label } of pages) {
          await page.goto(origin + path);
          await text(shown).waitFor();
          await capture(label);
          if (label === "keychain") {
            await button("Add a passkey").screenshot({ path: ".e2e/layout/labels-" + engine.name() + "-" + width + "-" + style + "-add-a-passkey.png" });
            await button("Rename Google Password Manager").click();
            await page.getByRole("textbox", { name: "Name for Google Password Manager" }).waitFor();
            await capture("rename-passkey");
          } else if (label === "new-organization") {
            await page.getByRole("radio", { name: "Self-hosted" }).click();
            await text("Server address").waitFor();
            await capture("self-hosted-organization");
          } else if (label === "approval") {
            await page.getByRole("checkbox", { name: "Trust this machine" }).click();
            await page.getByRole("textbox", { name: "Nickname" }).waitFor();
            await capture("trust-machine");
          }
        }
      }

      offline = true;
      await page.goto(origin + "/keychain");
      await button("Retry").waitFor();
      await capture("retry");
      expect(errors).toEqual([]);
    });
  })));
}, 95_000);
