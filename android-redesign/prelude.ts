// Copy B only: API calls are answered here, in memory, and the app starts signed in. Nothing reaches a network.
import { convexUrl } from "@jive-sh/server-client";
import { installFixtureSocket } from "./fixtureSocket";
import * as Linking from "expo-linking";
import * as SecureStore from "expo-secure-store";
import { AppState } from "react-native";

let noOrganizations = false;
let expireOnBackground = false;
let expired = false;
let renewed = false;
let sessionsFixture = "admin";
let catalogFixture = "one";
let failNextResume = false;
let approveOnBackground = false;
let waitingForReturn = false;
let failAccount = false;
let failPoll = false;
let githubApproved = false;
let connectorsFeedbackOffline = true;
Linking.addEventListener("url", async ({ url }) => {
  const catalog = /[?&]catalog=(empty|one|many|failed|long)/.exec(url);
  if (catalog !== null) catalogFixture = catalog[1]!;
  const sessions = /[?&]sessions=(admin|plain|one)/.exec(url);
  if (sessions !== null) sessionsFixture = sessions[1]!;
  if (url.includes("fixture=no-organizations")) noOrganizations = true;
  if (url.includes("fixture=expire")) expireOnBackground = true;
  if (url.includes("fixture=github-resume")) failNextResume = true;
  if (url.includes("fixture=github-approved")) approveOnBackground = true;
  if (url.includes("fixture=feedback-online")) connectorsFeedbackOffline = false;
  if (url.includes("fixture=feedback-offline")) connectorsFeedbackOffline = true;
  const appearance = /[?&]remoteAppearance=(dark|system)/.exec(url);
  if (appearance !== null) {
    const key = "jive.fixture.serverPreferences";
    const saved = JSON.parse(await SecureStore.getItemAsync(key) ?? "{}");
    await SecureStore.setItemAsync(key, JSON.stringify({ ...saved, appearance: appearance[1] }));
  }
  refreshSubscriptions();
});
AppState.addEventListener("change", (state) => {
  if (state === "background" && expireOnBackground) expired = true;
  if (state === "background" && failNextResume) {
    failNextResume = false;
    waitingForReturn = true;
    failAccount = true;
    failPoll = true;
  }
  if (state === "background" && approveOnBackground) githubApproved = true;
});

const now = Date.now();
const workflow = (slug: string) => {
  const name = "jive-agentic-workflow-" + slug;
  return { name, npmUrl: "https://www.npmjs.com/package/" + name };
};
const feedback = workflow("assign-feedback");
const community = {
  empty: [],
  one: [feedback],
  many: [feedback, workflow("build-package"), workflow("collect-docs"), workflow("write-report")],
  long: [workflow("annotate-" + "workflow-package-name-".repeat(6) + "long")],
};
const author = { username: "fixture-author" };
const feedbackPost = {
  postId: "fixture-post", section: "platform", body: "Plain <b>text</b> with https://example.com/feedback.",
  title: "A public feedback post", packageName: null, createdAt: now - 2000, editedAt: null,
  author, canEdit: true, canRemove: true, score: 1, myVote: 0,
};
const feedbackComment = {
  commentId: "fixture-comment", postId: feedbackPost.postId, body: "A public comment", createdAt: now - 1000, editedAt: null,
  author, canEdit: true, canRemove: true, score: 0, myVote: 0,
};
const longFeedbackPost = {
  ...feedbackPost, postId: "fixture-long", section: "abstractions", title: "A long plain-text post",
  body: "A long description must wrap at this phone width. ".repeat(15) + "unbroken".repeat(25) + " End of post.",
};
const maxEmail = "e".repeat(64) + "@" + ["a".repeat(63), "b".repeat(63), "c".repeat(58), "io"].join(".");
const answers: Record<string, unknown> = {
  "accounts:me": { username: "android-simple", createdAt: now, passkeys: [{ credentialId: "c", createdAt: now }] },
  "accounts:gitIdentity": { gitUsername: "ABCDEFGHIJKLMNOPQRSTUVWXYZ".repeat(4) + "ABCDEFGHIJKLMNOPQRSTUVWX", gitEmail: maxEmail },
  "ssh:publicKey": { publicKey: "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIAndroidSimpleTestKeyAndroidSimpleTest android-simple@jive.sh" },
  "machines:list": [
    { machineId: "m", name: "agenticloud", osName: "agenticloud", keyName: "bygone-resolute-puma", trusted: true, lastSignedInAt: now, location: { city: "Toronto", region: "Ontario", countryCode: "CA", latitude: 43.7, longitude: -79.4 } },
    { machineId: "n", name: "A laptop with a long name from its OS", osName: "Alex's MacBook Pro", keyName: "charm-cedar-slice", trusted: false, lastSignedInAt: now - 86400000 },
  ],
  "approvalDevices:list": [],
  "linkedDevices:list": { activeWithinMs: 300000, devices: [
    { deviceId: "p", name: "Alex's phone", osName: "Pixel 10 Pro", kind: "phone", thisDevice: true, signedIn: true, activeNow: true, lastActiveAt: now, remoteApproval: "off" },
    { deviceId: "m", name: "agenticloud", osName: "agenticloud", keyName: "bygone-resolute-puma", kind: "computer", trusted: true, thisDevice: false, signedIn: true, activeNow: true, lastActiveAt: now },
    { deviceId: "n", name: "A laptop with a long name from its OS", osName: "Alex's MacBook Pro", keyName: "charm-cedar-slice", kind: "computer", trusted: false, thisDevice: false, signedIn: false, activeNow: false, lastActiveAt: now - 2 * 86400000 },
    { deviceId: "b", name: "Chrome on macOS", osName: "Chrome on macOS", kind: "browser", thisDevice: false, signedIn: true, activeNow: false, lastActiveAt: now - 5 * 86400000 },
    { deviceId: "t", name: "Tablet", osName: "Pixel Tablet", kind: "phone", thisDevice: false, signedIn: true, activeNow: false, lastActiveAt: now - 3600000, remoteApproval: "off" },
    { deviceId: "o", name: "Old phone", osName: "Pixel 6", kind: "phone", thisDevice: false, signedIn: true, activeNow: false, lastActiveAt: now - 7200000, remoteApproval: "on" },
    { deviceId: "u", kind: "unknown", thisDevice: false, signedIn: true, activeNow: false },
  ] },
  "linkedDevices:history": [
    { at: now - 86400000, event: "request", outcome: "approved", approvedBy: { deviceId: "p", name: "Alex's phone" }, programs: [["jive login"]], location: { city: "Toronto", countryCode: "CA", latitude: 43.7, longitude: -79.4 } },
    { at: now - 90000000, event: "request", outcome: "refused", approvedBy: { deviceId: "p", name: "Alex's phone" }, programs: [["skill-sync", "jive login"]], location: { latitude: 43.7, longitude: -79.4 } },
    { at: now - 190000000, event: "request", outcome: "expired", programs: [["jive login"]] },
  ],
  "keychain:list": { sshPublicKey: "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIAndroidSimpleTestKeyAndroidSimpleTest android-simple@jive.sh", passkeys: [
    { passkeyId: "a", name: "Google Password Manager", addedAt: now - 40 * 86400000, lastUsedAt: now, usedByThisDevice: true },
    { passkeyId: "c", addedAt: now - 24 * 86400000, usedByThisDevice: false },
  ] },
  "organizations:list": [
    { name: "open-empires", codeRepositories: [{ owner: "open-empires", name: "open-empires-organization" }], convexServer: { hosting: "managed", url: "https://colorful-crane-140.convex.cloud" } },
    { name: "a-self-hosted-one", codeRepositories: [], convexServer: { hosting: "selfHosted", url: "https://convex.example.com" } },
    { name: "jive-sh", codeRepositories: [{ owner: "jive-sh", name: "server" }], convexServer: { hosting: "managed", url: "https://fiery-rat-314.convex.cloud" } },
  ],
  "organizations:usage": [
    { name: "open-empires", usage: { status: "measured", seedStatus: "partial", metrics: [
      { metric: "actionComputeConvexGbHours", unit: "GB-hours", currentMonth: 12345.678 }, { metric: "actionComputeCpuGbHours", unit: "GB-hours", currentMonth: 1 }, { metric: "actionComputeNodeJsGbHours", unit: "GB-hours", currentMonth: 0.4567 },
      { metric: "aiGatewayCostDollars", unit: "dollars", currentMonth: 12345.678 }, { metric: "databaseIoGb", unit: "GB", currentMonth: 12345.678 }, { metric: "dataEgressGb", unit: "GB", currentMonth: 0.00001 },
      { metric: "functionCalls", unit: "calls", currentMonth: 123456789 }, { metric: "queryMutationComputeGbHours", unit: "GB-hours", currentMonth: 12345.678 }, { metric: "searchQueryGb", unit: "Query-GB", currentMonth: 12345.678 },
    ] } },
    { name: "jive-sh", usage: { status: "unavailable", reason: "Its Convex deployment did not report its usage." } },
  ],
  "connections:connectable": { organizations: ["open-empires"] },
  "connections:pollGitHub": { status: "pending", pollAfterMs: 500 },
  "sessions:signOut": null,
  "approvalDevices:disable": null,
  "signInRequests:describe": { status: "pending", expiresAt: now + 600000, callers: [{ programs: ["launchd", "agenticloud-connect", "jive login"] }], machine: { name: "Layout MacBook Pro", osName: "Layout MacBook Pro", keyName: "charm-cedar-slice", keyStorage: "file", trusted: false }, ipAddress: "203.0.113.7", location: { city: "Toronto", region: "Ontario", countryCode: "CA", latitude: 43.7, longitude: -79.4 } },
};
const organizations = answers["organizations:list"] as Array<{ name: string; codeRepositories: ReadonlyArray<{ owner: string; name: string }>; convexServer?: { hosting: string; url: string } }>;
function organizationAnswer(path: string, name: string): unknown {
  const org = organizations.find((organization) => organization.name === name);
  if (org === undefined) return undefined;
  if (path === "organizations:connectorGroups") {
    const openEmpires = name === "open-empires";
    return { canConnect: openEmpires, categories: [
      { kind: "backend-host", name: "Backend host", packageName: "fixture-backend-host", connectors: [] },
      { kind: "git-host", name: "Git host", packageName: "fixture-git-host", connectors: [
        { system: "github", name: "GitHub", connectHosts: ["app"], resourceTypes: ["repository"],
          connections: githubApproved && openEmpires ? [{ connectionId: "hidden-github-id", accountName: "fixture-github",
            resources: org.codeRepositories.map(({ owner, name }) => ({ type: "repository", id: owner + ":" + name, name: owner + "/" + name })) }] : [] },
      ] },
      { kind: "package-registry", name: "Package registry", packageName: "fixture-package-registry", connectors: [
        { system: "npm", name: "npm", connectHosts: ["extension"], resourceTypes: ["package"],
          connections: openEmpires ? [{ connectionId: "hidden-npm-id", accountName: "fixture-npm",
            resources: [{ type: "package", id: "hidden-package-id", name: "@example/one-package" }] }] : [] },
      ] },
      { kind: "task-board", name: "Task board", packageName: "fixture-task-board", connectors: [{ system: "jira", name: "Jira", connectHosts: ["extension"], resourceTypes: ["board", "task"], connections: [] }] },
    ] };
  }
  if (path === "organizationMemberships:list") return { role: "owner", users: [{ username: "android-simple", role: "owner", you: true }] };
  if (path === "organizations:workflowsSnapshot") return { status: "read", workflows: name === "open-empires" ? [{ name: "skill-refinement", running: 2, waiting: 14, ends: [] }] : [] };
  if (path !== "organizations:billingSnapshot") return undefined;
  if (org.convexServer?.hosting !== "managed") return { hosting: org.convexServer?.hosting ?? "none" };
  if (name !== "open-empires") return { hosting: "managed", usage: { status: "unavailable" } };
  return { hosting: "managed", usage: { status: "measured", complete: false, monthEndsAt: Date.UTC(2027, 0, 1),
    prices: { url: "https://www.convex.dev/pricing", readOn: "2026-12-01", plan: "Professional" },
    lines: [
      { label: "Action compute, Convex", unit: "GB-hours", value: 12345.678 },
      { label: "AI Gateway", unit: "USD", value: 12345.68 },
      { label: "Data egress", unit: "GB", value: 0 },
      { label: "Function calls", unit: "calls", value: 123456789 },
      { label: "Query and mutation compute", unit: "GB-hours", value: 12345.678 },
    ],
  } };
}
globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
  const request = JSON.parse(String(init?.body ?? "{}")) as { path?: string; args?: Array<{ name?: string; appearance?: string; theme?: string; tabStyle?: string; section?: string }> };
  const path = String(request.path ?? "").replace(".js", "");
  if (path === "accounts:preferences" || path === "accounts:setPreferences") {
    const key = "jive.fixture.serverPreferences";
    const saved = JSON.parse(await SecureStore.getItemAsync(key) ?? "{}");
    const args = request.args?.[0];
    if (path === "accounts:setPreferences") {
      for (const field of ["appearance", "theme", "tabStyle"] as const) if (args?.[field] !== undefined) saved[field] = args[field];
      await SecureStore.setItemAsync(key, JSON.stringify(saved));
    }
    return new Response(JSON.stringify({ status: "success", value: saved, logLines: [] }), { status: 200, headers: { "content-type": "application/json" } });
  }
  if (path === "linkedDevices:list") {
    const { activeWithinMs, devices } = answers[path] as { activeWithinMs: number; devices: Array<{ deviceId: string; thisDevice: boolean; signedIn: boolean }> };
    const shown = (sessionsFixture === "one" ? devices.filter(({ thisDevice }) => thisDevice) : devices).map((device) => ({
      ...device, sessionAdmin: device.thisDevice ? sessionsFixture !== "plain" : device.deviceId === "m",
      ...(device.signedIn ? { sessionStartedAt: now - 60 * 60 * 1000 } : {}),
    }));
    return new Response(JSON.stringify({ status: "success", value: { activeWithinMs, devices: shown }, logLines: [] }), { status: 200, headers: { "content-type": "application/json" } });
  }
  const subscription = new Headers(init?.headers).has("X-Jive-Fixture-Subscription");
  if (path === "accounts:me" && !subscription && failAccount) { failAccount = false; throw new Error("Network request failed"); }
  if (path === "connections:pollGitHub" && failPoll) { failPoll = false; throw new Error("Network request failed"); }
  if (path === "sessions:renew") {
    if (AppState.currentState !== "active") throw new Error("Renewal issued outside the foreground");
    renewed = true;
    const value = expired ? null : { username: "android-simple", sessionExpiresAt: Date.now() + 600_000 };
    return new Response(JSON.stringify({ status: "success", value, logLines: [] }), { status: 200, headers: { "content-type": "application/json" } });
  }
  if (path === "accounts:me" && !subscription && !renewed) throw new Error("The foreground session did not renew at launch");
  if (path === "organizations:list" && noOrganizations) return new Response(JSON.stringify({ status: "success", value: [], logLines: [] }), { status: 200, headers: { "content-type": "application/json" } });
  if (path === "workflows:list") {
    if (catalogFixture === "failed") throw new Error("Network request failed");
    const workflows = community[catalogFixture as keyof typeof community];
    return new Response(JSON.stringify({ status: "success", value: workflows, logLines: [] }), { status: 200, headers: { "content-type": "application/json" } });
  }
  if (path === "feedback:listPosts" || path === "feedback:listComments") {
    const section = request.args?.[0]?.section;
    if (section === "connectors" && connectorsFeedbackOffline) throw new Error("Network request failed");
    const page = path === "feedback:listComments" ? [feedbackComment]
      : section === "platform" ? [feedbackPost] : section === "abstractions" ? [longFeedbackPost] : [];
    return new Response(JSON.stringify({ status: "success", value: { page, isDone: true, continueCursor: "" }, logLines: [] }), { status: 200, headers: { "content-type": "application/json" } });
  }
  const reply = path === "connections:startGitHub" ? { status: "started", requestId: "fixture-request", userCode: "TEST-CODE", verificationUrl: "https://github.com/login/device", expiresAt: Date.now() + 120000, pollAfterMs: 500 }
    : path === "connections:pollGitHub" && githubApproved ? { status: "connected", account: "fixture-github" }
      : path === "connections:pollGitHub" && waitingForReturn ? { status: "pending", pollAfterMs: 30000 }
      : organizationAnswer(path, request.args?.[0]?.name ?? "");
  console.log(`prelude call ${path}`);
  return new Response(JSON.stringify(reply !== undefined || path in answers ? { status: "success", value: reply ?? answers[path], logLines: [] } : { status: "error", errorMessage: `android-simple has no answer for ${path}`, logLines: [] }), { status: 200, headers: { "content-type": "application/json" } });
}) as typeof fetch;

const refreshSubscriptions = installFixtureSocket({ origin: convexUrl });
