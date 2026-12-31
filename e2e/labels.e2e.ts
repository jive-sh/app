import { convexUrl } from "@jive-sh/server-client";
import { expect, test } from "bun:test";
import { Effect, Option } from "effect";
import { mkdirSync } from "node:fs";
import { chromium, devices, webkit, type Page } from "playwright";
import { ABSENT } from "../src/testDoubles/absent";
import { inBrowser } from "./support/browser";
import { chooseGitHub, fixtureGitHubGroup, publicIndex } from "./support/connectorGroups";
import { pageTools } from "./support/bundle";
import { playServers, UNREACHABLE } from "./support/playServers";
import { serveWebsite } from "./support/website";

const organization = "an-organization-with-a-long-name-that-still-fits-the-selector";
const workflow = "jive-agentic-workflow-with-a-much-longer-package-name-for-the-small-screen";
const longMember = "member-with-a-longer-name-that-has-to-wrap-on-a-small-screen";
const requestPath = "/login?request=layout-approval";
const widths = [360, 393, 412];
const passkey = { passkeyId: "first", name: "Google Password Manager", addedAt: 0, usedByThisDevice: true };
const now = Date.now();
/** A request to approve an action, with every name as long as they get. */
const actionRequest = {
  challengeId: "layout-action",
  webAuthnChallenge: "bGF5b3V0",
  actor: "agent",
  requestedBy: "workflow:" + workflow,
  workflow,
  step: "publish-the-release-after-every-check-has-passed",
  actionLabel: "Administer repository collaborators",
  resourceTypeLabel: "GitHub repository",
  targetLabel: "northwind/storefront-with-a-much-longer-repository-name-than-most",
  changeSummary: `Commit to main: "Release the storefront" (3 files: src/index.ts, src/checkout/payment-methods.ts, package.json, +12 more)`,
  description: "Confirm changes to core repositories",
  status: "pending",
  createdAt: now,
  expiresAt: now + 3_600_000,
  serverNow: now,
};

async function auditText(page: Page, label: string) {
  const cropped = await page.evaluate(() => {
    const { all } = window.inPage;
    const labels: string[] = [];
    /** Every text of the page with the element that holds it. */
    const texts = all(Element, "*").flatMap((parent) =>
      Array.from(parent.childNodes)
        .filter((child) => child instanceof Text)
        .map((node) => ({ node, parent, text: node.data.trim() })),
    );
    for (const { node, parent, text } of texts) {
      if (text === "" || parent.matches(":is(script, style, [hidden], [aria-hidden=true]), :is(script, style, [hidden], [aria-hidden=true]) *")) continue;
      if (getComputedStyle(parent).visibility !== "visible") continue;
      const range = new Range();
      range.selectNodeContents(node);
      const rects = Array.from(range.getClientRects()).filter(({ width, height }) => width > 0 && height > 0);
      if (rects.length === 0) continue;
      const around = all(Element, "*").filter((element) => element.contains(parent));
      /** The control the text belongs to, if it belongs to one. */
      const control = around.filter((element) => element.matches("button,[role=button],[role=tab],[role=radio],[role=checkbox],[role=switch]")).slice(-1);
      let left = 0;
      let right = innerWidth;
      let top = -Infinity;
      let bottom = Infinity;
      for (const element of around) {
        const style = getComputedStyle(element);
        if (style.display === "inline" || style.display === "contents") continue;
        const area = element.getBoundingClientRect();
        if (control.includes(element) || style.overflowX === "hidden" || style.overflowX === "clip") {
          left = Math.max(left, area.left);
          right = Math.min(right, area.right);
        }
        if (control.includes(element) || style.overflowY === "clip") {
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

test.each(widths)(
  "every screen fits its labels at %i px",
  async (width) => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const { origin } = yield* serveWebsite();
          const engine = process.env.JIVE_LABEL_WEBKIT === "1" ? webkit : chromium;
          const browser = yield* Effect.acquireRelease(
            inBrowser("launch the browser", () => engine.launch({ headless: true })),
            (browser) => Effect.promise(() => browser.close()),
          );

          yield* inBrowser("read the text on all app screens with a phone viewport", async () => {
            const context = await browser.newContext({ ...devices["iPhone 15"], viewport: { width, height: 915 }, deviceScaleFactor: 1 });
            const page = await context.newPage();
            await page.addInitScript({ content: `${await pageTools()}\nwindow.inPage.installFixtureSocket(${JSON.stringify({ origin: convexUrl })});` });
            const errors: string[] = [];
            page.on("pageerror", (error) => errors.push(error.message));
            mkdirSync(".e2e/layout", { recursive: true });
            let tabStyle = "flat";
            let offline = false;
            const device = {
              deviceId: "browser",
              name: "This browser",
              kind: "browser",
              thisDevice: true,
              signedIn: true,
              activeNow: true,
              lastActiveAt: now,
              sessionStartedAt: now,
              sessionAdmin: true,
            };
            const repository = { owner: "jive-sh", name: "sample-repository" };
            const capture = async (label: string) => {
              await page.screenshot({ path: ".e2e/layout/labels-" + engine.name() + "-" + width + "-" + tabStyle + "-" + label + ".png", fullPage: true });
              await auditText(page, label + " at " + width + " px");
            };
            const text = (label: string) => page.getByText(label, { exact: true }).first();
            const button = (label: string) => page.getByRole("button", { name: label, exact: true });

            await playServers(page, {
              origin,
              answer: async ({ name: called, args }) => {
                if (offline && called === "accounts:me") return UNREACHABLE;
                const answers: Record<string, unknown> = {
                  "sessions:renew": { username: "test-account", sessionExpiresAt: now + 120_000 },
                  "accounts:me": { username: "test-account", createdAt: 0, passkeys: [] },
                  "accounts:gitIdentity": { gitUsername: "git-username-for-testing", gitEmail: "longer-username-with-hyphens@example.org" },
                  "accounts:preferences": { tabStyle, appearance: "dark", theme: "slate" },
                  "linkedDevices:list": {
                    activeWithinMs: 300_000,
                    devices: [
                      device,
                      {
                        ...device,
                        thisDevice: false,
                        deviceId: "other",
                        name: "A device with a longer name",
                        kind: "computer",
                        trusted: true,
                        activeNow: false,
                      },
                    ],
                  },
                  "linkedDevices:history": [
                    { at: now, event: "request", outcome: "approved", programs: [["jive login"]], approvedBy: { deviceId: "browser", name: "This browser" } },
                  ],
                  "keychain:list": {
                    passkeys: [passkey, { ...passkey, passkeyId: "second", name: "A second passkey", usedByThisDevice: false }],
                  },
                  "organizations:list": [
                    {
                      name: organization,
                      codeRepositories: [repository],
                      deployingRepository: repository,
                      convexServer: { hosting: "managed", url: convexUrl },
                      awaitingFirstDeploy: false,
                    },
                  ],
                  "keys:sshPublicKey": {
                    publicKey: "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAILpL02tMiElRZxoVJGXM0cuw/iZybuLHh2fTo6k5a8Gf jive.sh",
                  },
                  "pendingGitHostConnections:options": [
                    {
                      system: "github",
                      name: "GitHub",
                      packageName: "jive-connector-github",
                      mount: "github",
                      connect: { inputs: [], steps: [{ kind: "device-code" }, { kind: "done" }] },
                      resourcePermissions: [{ provider: "git-host", resourceType: "repository", label: "Repositories", description: "Git repositories" }],
                    },
                  ],
                  "pendingGitHostConnections:list": [
                    {
                      id: "pending-layout",
                      system: "github",
                      mount: "github",
                      packageName: "jive-connector-github",
                      account: { id: "1", name: "test-account" },
                      expiresAt: now + 600_000,
                    },
                  ],
                  "pendingGitHostConnections:listRepositories": {
                    status: "ok",
                    account: { id: "1", name: "test-account" },
                    repositories: [
                      {
                        owner: "jive-sh",
                        name: "sample-repository",
                        fullName: "jive-sh/sample-repository",
                        immutableId: "101",
                        ownerImmutableId: "202",
                        ownerType: "organization",
                        visibility: "private",
                        defaultBranch: "main",
                        url: "https://github.com/jive-sh/sample-repository",
                        canPush: true,
                      },
                    ],
                  },
                  "connectors:groups": fixtureGitHubGroup({
                    maybeConnected: Option.some({ account: "test-account", repositories: ["jive-sh/sample-repository"] }),
                    owner: true,
                  }),
                  "packageIndex:list":
                    args.kind === "workflow"
                      ? [{ name: workflow, kind: "workflow", firstSeenAt: 0, npmUrl: "https://www.npmjs.com/package/" + workflow }]
                      : publicIndex(args.kind),
                  "connections:connectable": { organizations: [organization] },
                  "workflowView:list": [{ name: "An installed workflow", usesAgents: false, usesCode: true, registered: ABSENT }],
                  "workflowView:workflowPause": false,
                  "workflowView:spendingLimit": ABSENT,
                  "billing:organization": {
                    hosting: "managed",
                    tier: "pro",
                    tiers: [
                      {
                        id: "free",
                        name: "Free",
                        description: "Starter monthly per-deployment limits for new managed organizations.",
                        limits: [
                          { key: "database-io", label: "Database I/O", unit: "GB", window: "month", warning: 4, disable: 5 },
                          { key: "function-calls", label: "Function calls", unit: "calls", window: "month", warning: 1_600_000, disable: 2_000_000 },
                          { key: "data-egress", label: "Data egress", unit: "GB", window: "month", warning: 4, disable: 5 },
                          { key: "query-mutation-compute", label: "Query and mutation compute", unit: "GB-hours", window: "month", warning: 20, disable: 25 },
                        ],
                      },
                      {
                        id: "pro",
                        name: "Pro",
                        description: "Standard monthly limits sized so active organizations stay within team allowance.",
                        limits: [
                          { key: "database-io", label: "Database I/O", unit: "GB", window: "month", warning: 12, disable: 15 },
                          { key: "function-calls", label: "Function calls", unit: "calls", window: "month", warning: 6_400_000, disable: 8_000_000 },
                          { key: "data-egress", label: "Data egress", unit: "GB", window: "month", warning: 12, disable: 15 },
                          { key: "query-mutation-compute", label: "Query and mutation compute", unit: "GB-hours", window: "month", warning: 64, disable: 80 },
                        ],
                      },
                      {
                        id: "scale",
                        name: "Scale",
                        description: "High-throughput monthly limits matching the full Convex Pro monthly allowance.",
                        limits: [
                          { key: "database-io", label: "Database I/O", unit: "GB", window: "month", warning: 40, disable: 50 },
                          { key: "function-calls", label: "Function calls", unit: "calls", window: "month", warning: 20_000_000, disable: 25_000_000 },
                          { key: "data-egress", label: "Data egress", unit: "GB", window: "month", warning: 40, disable: 50 },
                          { key: "query-mutation-compute", label: "Query and mutation compute", unit: "GB-hours", window: "month", warning: 200, disable: 250 },
                        ],
                      },
                    ],
                    limitsSync: { status: "synced", syncedAt: now },
                    usage: {
                      status: "measured",
                      complete: true,
                      monthEndsAt: now,
                      sampledAt: now,
                      metrics: [
                        { key: "database-io", label: "Database I/O", unit: "GB", used: 12.6, warning: 12, limit: 15 },
                        { key: "function-calls", label: "Function calls", unit: "calls", used: 2_400_000, warning: 6_400_000, limit: 8_000_000 },
                        { key: "data-egress", label: "Data egress", unit: "GB", used: 0, warning: 12, limit: 15 },
                        { key: "query-mutation-compute", label: "Query and mutation compute", unit: "GB-hours", used: 12, warning: 64, limit: 80 },
                      ],
                      lines: [
                        { label: "Query and mutation compute", unit: "GB-hours", value: 12 },
                        { label: "Data egress", unit: "GB", value: 0 },
                      ],
                      prices: { plan: "Professional", readOn: "2026-12-02", url: "https://www.convex.dev/pricing" },
                    },
                  },
                  "organizations:billingSnapshot": {
                    hosting: "managed",
                    usage: {
                      status: "measured",
                      complete: true,
                      monthEndsAt: now,
                      lines: [
                        { label: "Query and mutation compute", unit: "GB-hours", value: 123456 },
                        { label: "Data egress", unit: "GB", value: 0 },
                      ],
                      prices: { plan: "Professional", readOn: "2026-12-02", url: "https://www.convex.dev/pricing" },
                    },
                  },
                  "organizationMemberships:list": {
                    role: "owner",
                    users: [
                      { username: "test-account", role: "owner", you: true },
                      { username: longMember, role: "member", you: false },
                    ],
                  },
                  "workflows:list": [{ name: workflow, npmUrl: "https://www.npmjs.com/package/" + workflow }],
                  "feedback:listPosts": { page: [], isDone: true, continueCursor: "" },
                  "twoFactor:listPending": [actionRequest],
                  "twoFactor:getChallenge":
                    args.challengeId === actionRequest.challengeId ? { status: "found", challenge: actionRequest } : { status: "missing" },
                  "signInRequests:describe":
                    args.requestId === "expired" || args.requestId === "missing"
                      ? ABSENT
                      : {
                          status: "pending",
                          expiresAt: now + 60_000,
                          callers: [{ programs: ["jive login"] }],
                          machine: { name: "Layout laptop", keyName: "fixture-machine-key", trusted: false },
                        },
                  "signInRequests:describeExpired":
                    args.requestId === "expired"
                      ? {
                          requestedAt: now,
                          callers: [{ programs: ["launchd", "a-program-with-a-much-longer-name", "jive"] }, { programs: ["zsh", "jive"] }],
                          jiveVersion: "0.30.0",
                          ipAddress: "2001:db8:1234:5678:9abc:def0:1234:5678",
                          location: { city: "Toronto", region: "Ontario", countryCode: "CA", latitude: 43.7, longitude: -79.4 },
                          machine: { name: "A layout laptop with a longer name", keyName: "fixture-machine-key", trusted: false },
                        }
                      : ABSENT,
                  "signInRequests:refuse": ABSENT,
                };
                return called in answers ? answers[called] : UNREACHABLE;
              },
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
            const approvalPath = "/approvals?organization=" + organization + "&request=";
            const pages = [
              { path: "/", shown: "This device", label: "sessions" },
              { path: "/approvals", shown: actionRequest.targetLabel, label: "action-requests" },
              { path: approvalPath + actionRequest.challengeId, shown: actionRequest.changeSummary, label: "action-request" },
              { path: approvalPath + "gone", shown: "Back to Approvals", label: "action-request-gone" },
              { path: "/keychain", shown: "Add a passkey", label: "keychain" },
              { path: "/preferences", shown: "Appearance", label: "preferences" },
              { path: "/profile", shown: "Git email", label: "profile" },
              { path: orgPath, shown: "+ Add connection", label: "connectors" },
              { path: orgPath + "&tab=workflows", shown: "An installed workflow", label: "workflows" },
              { path: orgPath + "&tab=billing", shown: "Query and mutation compute", label: "billing" },
              { path: orgPath + "&tab=teams", shown: "Add", label: "teams" },
              { path: orgPath + "&tab=settings", shown: "Convex Hosting", label: "settings" },
              { path: "/organizations/new", shown: "Continue with test-account", label: "new-organization" },
              { path: "/community", shown: workflow, label: "community" },
              { path: "/community/feedback", shown: "New post", label: "feedback" },
              { path: requestPath, shown: "Refuse", label: "approval" },
              { path: "/login?request=expired&approval=layout-fixture", shown: "Sign-In Request Expired", label: "expired" },
              {
                path: "/login?request=missing",
                shown:
                  "This sign-in request can’t be approved. It has expired or was already completed. Start a new sign-in from the other device to get a fresh link.",
                label: "missing",
              },
            ];
            for (const style of ["flat", "boxed"]) {
              tabStyle = style;
              for (const { path, shown, label } of pages) {
                await page.goto(origin + path);
                if (label === "connectors") await chooseGitHub(page);
                await text(shown).waitFor();
                await capture(label);
                if (label === "keychain") {
                  await button("Add a passkey").screenshot({ path: ".e2e/layout/labels-" + engine.name() + "-" + width + "-" + style + "-add-a-passkey.png" });
                  await button("Rename Google Password Manager").click();
                  await page.getByRole("textbox", { name: "Name for Google Password Manager" }).waitFor();
                  await capture("rename-passkey");
                } else if (label === "new-organization") {
                  await button("Continue with test-account").click();
                  await page.getByRole("button", { name: "jive-sh/sample-repository, private", exact: true }).click();
                  await text("Convex Hosting").waitFor();
                  await capture("new-organization-details");
                  await page.getByRole("radio", { name: "Self-hosted" }).click();
                  await text("Server address").waitFor();
                  await capture("self-hosted-organization");
                } else if (label === "approval") {
                  await page.getByRole("checkbox", { name: "Trust this machine" }).click();
                  await page.getByRole("textbox", { name: "Nickname" }).waitFor();
                  await capture("trust-machine");
                } else if (label === "expired") {
                  await text("launchd › a-program-with-a-much-longer-name › jive").waitFor();
                  await text("⚠ Not trusted").waitFor();
                  for (const action of [button("Approve"), button("Refuse"), page.getByRole("checkbox")]) expect(await action.count()).toBe(0);
                }
              }
            }

            offline = true;
            await page.goto(origin + "/keychain");
            // Offline, a launch opens on what the last one saved. With nothing saved there is only Retry.
            await button("Add a passkey").waitFor();
            await page.evaluate(() => {
              for (const key of Object.keys(sessionStorage)) if (key.startsWith("live-data/")) sessionStorage.removeItem(key);
            });
            await page.goto(origin + "/keychain");
            await button("Retry").waitFor();
            await capture("retry");
            expect(errors).toEqual([]);
          });
        }),
      ),
    );
  },
  95_000,
);
