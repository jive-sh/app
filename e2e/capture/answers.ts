import { convexUrl } from "@jive-sh/server-client";
import { activityOfGraph, finishedActivityRuntime } from "@jive-sh/workflow-platform";
import { proposed, proposedDraft, today } from "../../src/reviews/skillRefinement";
import { ABSENT } from "../../src/testDoubles/absent";
import { publicIndex } from "../support/connectorGroups";
import { SETUP_ACCOUNT, setupAccountGroups } from "../support/connectorSetup";
import type { ServerCall } from "../support/playServers";
import { textArg } from "../support/postedCall";
import { memberModels, withAgentModels } from "../support/workflowModels";

/**
 * What Jive's and an organization's servers answer while the screens are captured: the example data of the end-to-end
 * tests, with every name, address and key in it invented.
 */
export type Answers = Readonly<Record<string, (call: ServerCall) => unknown>>;

export const ORGANIZATION = "fixture-org";
export const ACCOUNT = "fixture-user";
export const TEAMMATE = "fixture-teammate";
export const REPOSITORY = "acme-org/starter-repo";
export const PROPOSAL = "mock/skill-refinement-proposed";
export const now = Date.now();
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export const onePage = (page: ReadonlyArray<unknown>) => ({ page, isDone: true, continueCursor: "" });
const npmPage = (name: string) => "https://www.npmjs.com/package/" + name;

/** The invented key `connectorSetup.ts` gives its account. */
const SSH_PUBLIC_KEY = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIMadeUpKeyForTestsOnlyNobodyHoldsItsSecret00 jive.sh";

export const organizationNamed = (name: string, awaitingFirstDeploy: boolean) => {
  const repository = { owner: name, name: "studio-org" };
  return { name, codeRepositories: [repository], deployingRepository: repository, convexServer: { hosting: "managed", url: convexUrl }, awaitingFirstDeploy };
};

const thisPhone = {
  deviceId: "current",
  name: "Pocket phone",
  kind: "phone",
  thisDevice: true,
  signedIn: true,
  activeNow: true,
  sessionAdmin: true,
  sessionStartedAt: now - 28 * MINUTE,
};
const laptop = {
  deviceId: "other",
  name: "Work laptop",
  kind: "computer",
  thisDevice: false,
  signedIn: true,
  activeNow: false,
  sessionAdmin: true,
  trusted: true,
  lastActiveAt: now - 3 * HOUR,
  sessionStartedAt: now - 2 * DAY,
};

const signInRequest = {
  requestedAt: now,
  callers: [{ programs: ["launchd", "agenticloud-connect", "jive"] }],
  jiveVersion: "0.30.0",
  ipAddress: "203.0.113.7",
  location: { city: "Springfield", region: "Example State", countryCode: "US", latitude: 0, longitude: 0 },
  machine: { name: "Layout laptop", keyName: "fixture-machine-key", trusted: false },
};

const waitingFor = (userCode: string) => ({
  status: "waiting",
  requestId: "fixture-request",
  step: { kind: "device-code", userCode, verificationUrl: "https://example.com/approval", expiresAt: Date.now() + 10 * MINUTE, pollAfterMs: 5000 },
});

const deviceCode = { inputs: [], steps: [{ kind: "device-code" }, { kind: "done" }] };
const offer = (provider: string, resourceType: string, label: string) => ({ provider, resourceType, label, description: label, permissions: ["read"] });
const connector = (input: { readonly mount: string; readonly name: string; readonly offers?: ReadonlyArray<object>; readonly connections: ReadonlyArray<object> }) => ({
  system: input.mount,
  connectHosts: ["app"],
  connect: deviceCode,
  resourceTypes: [],
  ...input,
});
const groupsOf = (connectors: ReadonlyArray<object>) => ({ canConnect: true, categories: [{ kind: "git-host", name: "Git host", connectors }] });
const packages = offer("package-registry", "package", "Packages");
const zones = offer("domain-host", "zone", "Zones");

/** Several connectors, with accounts in each status (`connectorAccounts.e2e.ts`). */
const connectorGroups = groupsOf([
  {
    ...connector({
      mount: "github",
      name: "GitHub",
      offers: [offer("git-host", "repository", "Repositories")],
      connections: [
        {
          connectionId: "github:1",
          method: "personal-account",
          accountName: "fixture-owner",
          resources: ABSENT,
          enabled: [],
          status: { _tag: "SetupIncomplete", missing: ["sshKey"] },
          setup: [
            {
              _tag: "OrganizationSshKey",
              step: "sshKey",
              keyTitle: `Jive - ${ORGANIZATION}`,
              instructions: "Add the organization key.",
              url: "https://github.com/settings/ssh/new",
            },
          ],
        },
        {
          connectionId: "github:2",
          method: "jive-app",
          accountName: "fixture-release-bot",
          resources: ABSENT,
          enabled: [],
          status: { _tag: "SignInExpired" },
        },
      ],
    }),
    connect: ABSENT,
    connectOptions: [
      { ...deviceCode, id: "personal-account", label: "Personal account", description: "Use a personal account." },
      {
        ...deviceCode,
        id: "jive-app",
        label: "Jive GitHub App",
        description: "Choose an organization.",
        inputs: [{ name: "organization", input: { _tag: "FreeText" } }],
      },
    ],
  },
  connector({
    mount: "npm",
    name: "npm",
    offers: [packages],
    connections: [
      {
        connectionId: "npm:1",
        accountName: "fixture-npm-bot",
        resources: ABSENT,
        enabled: [packages],
        status: { _tag: "SetupIncomplete", missing: ["passkey"] },
        setup: [
          {
            _tag: "OrganizationPasskey",
            step: "passkey",
            rpId: "www.npmjs.com",
            instructions: `Click Add Security Key and choose Jive (${ORGANIZATION})`,
            url: "https://www.npmjs.com/settings/fixture-npm-bot/tfa",
            signerConfigured: true,
          },
        ],
      },
    ],
  }),
  connector({
    mount: "cloudflare",
    name: "Cloudflare",
    offers: [zones],
    connections: [{ connectionId: "cloudflare:1", accountName: "Fixture Domains", resources: ABSENT, enabled: [zones], status: { _tag: "Connected" } }],
  }),
  connector({ mount: "digitalocean", name: "DigitalOcean", offers: [offer("compute", "worker", "Workers")], connections: [] }),
]);

/** One connected account that something uses, and resource types that something needs (`organizationSettingsAndNew.e2e.ts`). */
export const usedConnectorGroups = groupsOf([
  {
    ...connector({
      mount: "github",
      name: "GitHub",
      connections: [
        {
          connectionId: "github:1",
          accountName: "acme-bot",
          enabled: [{ provider: "git-host", resourceType: "repository" }],
          resources: ABSENT,
          usedBy: [`${ORGANIZATION}/studio-org`, "Release workflow"],
          status: { _tag: "Connected" },
        },
      ],
    }),
    resourceTypes: ["repository", "site"],
    resourcePermissions: [
      {
        provider: "git-host",
        resourceType: "repository",
        label: "Repositories",
        description: "Read and write repositories",
        permissions: ["read", "write"],
        neededFor: ["Organization repo", "Deploy workflow"],
      },
      {
        provider: "static-site-host",
        resourceType: "site",
        label: "Pages sites",
        description: "Publish static sites",
        permissions: ["deploy"],
        neededFor: [],
      },
    ],
  },
]);
export const setupGroups = setupAccountGroups(ORGANIZATION);
export const SETUP_ROW = `Open GitHub ${SETUP_ACCOUNT}, Setup incomplete`;

const repositoryNamed = (name: string, canPush: boolean, visibility: "private" | "public") => ({
  owner: "acme-org",
  name,
  fullName: "acme-org/" + name,
  immutableId: name,
  ownerImmutableId: "601",
  ownerType: "organization",
  visibility,
  defaultBranch: "main",
  url: "https://github.com/acme-org/" + name,
  canPush,
});

const running = withAgentModels({ ...today, description: "Turns one piece of feedback into a tested change to a skill." });
const proposedGraphs = new Map<string, unknown>([
  [
    today.name,
    withAgentModels({ ...proposed, description: "Turns one piece of feedback into a skill change that beats today's skill in a judged comparison." }),
  ],
  ["draft", proposedDraft],
]);
const NO_SPEND = { fresh: 0, cacheWrite: 0, cacheRead: 0, output: 0, costUsd: 0 };
const NO_STATS = {
  calls: 0,
  running: 0,
  failed: 0,
  tasks: 0,
  endStates: [],
  filesWritten: 0,
  wallSeconds: 0,
  perTask: { wallSeconds: { median: 0, p90: 0 } },
  spend: NO_SPEND,
};
const JUDGE_STATS = {
  ...NO_STATS,
  calls: 12,
  running: 2,
  failed: 1,
  tasks: 9,
  endStates: [
    { endState: "a candidate wins", runs: 3 },
    { endState: "no winner, a round left", runs: 2 },
    { endState: "no winner in the last round", runs: 2 },
  ],
  wallSeconds: 2160,
  perTask: { wallSeconds: { median: 240, p90: 300 } },
};
const JUDGE_RUNS = [
  { task: "task-2", call: 1, status: "running", startedAt: now - 2 * MINUTE, spend: NO_SPEND, transcripts: [] },
  {
    task: "task-1",
    call: 1,
    status: "ended",
    startedAt: now - 9 * MINUTE,
    endedAt: now - 8 * MINUTE,
    endState: "a candidate wins",
    modelChoice: { model: "claude-opus-5-5", connector: "First account" },
    spend: NO_SPEND,
    transcripts: [],
  },
];
const INSTALLED = [{ end: "installed", tasks: 8 }];
const budgets = { agents: { inUse: 1, limit: 3 }, cpu: { inUse: 0, limit: 0 } };
/** Two tasks in Judge and two waiting for it (`workflowPage.e2e.ts`). */
const activityAt = (asOf: number) =>
  finishedActivityRuntime(
    {
      workflow: activityOfGraph(running),
      asOf,
      modelGroups: memberModels(running),
      running: [
        { id: "in-progress", step: "judge", title: "Review the example", since: asOf - 12 * MINUTE },
        { id: "checking", step: "judge", title: "Compare the replies", since: asOf - 3000 },
      ],
      queued: [
        { id: "pending", edge: "step.ab.written>step.judge", title: "Review the next case", since: asOf - 20 * MINUTE },
        { id: "waiting", edge: "step.ab.written>step.judge", title: "Check the next reply", since: asOf - 4000 },
      ],
      attempts: [],
      completions: [],
    },
    { localCounts: "available" },
  );

const limitsOf = (io: number, calls: number, compute: number) => [
  { key: "database-io", label: "Database I/O", unit: "GB", window: "month", warning: io * 0.8, disable: io },
  { key: "function-calls", label: "Function calls", unit: "calls", window: "month", warning: calls * 0.8, disable: calls },
  { key: "data-egress", label: "Data egress", unit: "GB", window: "month", warning: io * 0.8, disable: io },
  { key: "query-mutation-compute", label: "Query and mutation compute", unit: "GB-hours", window: "month", warning: compute * 0.8, disable: compute },
];
/** `organizationBilling.e2e.ts`. */
const billing = {
  hosting: "managed",
  tier: "pro",
  tiers: [
    { id: "free", name: "Free", description: "Starter monthly per-deployment limits for new managed organizations.", limits: limitsOf(5, 2_000_000, 25) },
    { id: "pro", name: "Pro", description: "Standard monthly limits sized so active organizations stay within team allowance.", limits: limitsOf(15, 8_000_000, 80) },
    { id: "scale", name: "Scale", description: "High-throughput monthly limits matching the full Convex Pro monthly allowance.", limits: limitsOf(50, 25_000_000, 250) },
  ],
  limitsSync: { status: "synced", syncedAt: now - 5 * MINUTE },
  usage: {
    status: "measured",
    complete: true,
    monthEndsAt: Date.UTC(new Date(now).getUTCFullYear(), new Date(now).getUTCMonth() + 1, 1),
    sampledAt: now - 5 * MINUTE,
    metrics: [
      { key: "database-io", label: "Database I/O", unit: "GB", used: 12.6, warning: 12, limit: 15 },
      { key: "function-calls", label: "Function calls", unit: "calls", used: 3_200_000, warning: 6_400_000, limit: 8_000_000 },
      { key: "data-egress", label: "Data egress", unit: "GB", used: 15.4, warning: 12, limit: 15 },
      { key: "query-mutation-compute", label: "Query and mutation compute", unit: "GB-hours", used: 24, warning: 64, limit: 80 },
    ],
    lines: [
      { label: "Database I/O", unit: "GB", value: 12.6, included: 50, projectedValue: 14, projectedCost: 0 },
      { label: "Function calls", unit: "calls", value: 3_200_000, included: 25_000_000, projectedValue: 3_550_000, projectedCost: 0 },
      { label: "Data egress", unit: "GB", value: 15.4, included: 50, projectedValue: 17.1, projectedCost: 0 },
      { label: "Query and mutation compute", unit: "GB-hours", value: 24, projectedValue: 26.6, projectedCost: 0 },
      { label: "AI Gateway", unit: "USD", value: 2.5, projectedValue: 2.75, projectedCost: 2.75 },
    ],
    projectedCost: 2.75,
    prices: { plan: "Professional", readOn: "2026-12-01", url: "https://www.convex.dev/pricing" },
  },
};

const teamNamed = (name: string, description: string) => ({ name, description, isDefault: false, capabilities: [], passkeys: [], resourceGrants: [] });

const workflowPackages = ["assign-feedback", "build-package", "check-branches", "collect-docs", "generate-report", "write-release"].map((slug) => {
  const name = "jive-agentic-workflow-" + slug;
  return { name, npmUrl: npmPage(name) };
});

/** One post for each Feedback section, the last as long as one gets (`feedback.e2e.ts`). */
const postsOf = (section: string) => {
  const post = {
    section,
    packageName: ABSENT,
    editedAt: ABSENT,
    author: { username: "another-author" },
    canEdit: false,
    canRemove: false,
    myVote: 0,
    createdAt: now - 3 * HOUR,
    score: 2,
  };
  const posts: Readonly<Record<string, ReadonlyArray<object>>> = {
    platform: [
      { ...post, postId: "platform-1", title: "Test the small-screen layout", body: "Plain text. See https://example.com/feedback.", myVote: 1 },
      { ...post, postId: "platform-2", title: "A second post", body: "Test the install page.", author: { username: ACCOUNT }, canEdit: true, canRemove: true, score: 1 },
    ],
    workflows: [
      { ...post, postId: "workflows-1", title: "Workflow discussion", body: "Discuss this workflow.", packageName: "jive-agentic-workflow-generate-report" },
    ],
    connectors: [{ ...post, postId: "connectors-1", title: "Connector discussion", body: "Discuss this connector.", packageName: "jive-connector-github" }],
    abstractions: [
      { ...post, postId: "abstractions-1", title: "A long post for a small screen", body: "The complete text should wrap on small screens. ".repeat(8) },
    ],
  };
  return section in posts ? posts[section] : [];
};
const commentsOn = (postId: string) => {
  const comment = { postId, editedAt: ABSENT, myVote: 0 };
  return [
    { ...comment, commentId: postId + "-older", body: "First comment", author: { username: "another-author" }, canEdit: false, canRemove: false, score: 0, createdAt: now - 2 * HOUR },
    { ...comment, commentId: postId + "-newer", body: "Second comment", author: { username: ACCOUNT }, canEdit: true, canRemove: true, score: 1, createdAt: now - 25 * MINUTE },
  ];
};

/** What every screen gets unless it says otherwise. A call that isn't here goes unanswered, as from a server that is away. */
export const ANSWERS: Answers = {
  "sessions:renew": () => ({ username: ACCOUNT, sessionExpiresAt: Date.now() + HOUR }),
  "sessions:passkeyProviders": () => [{ sessionId: "phone", name: "Pocket phone", thisDevice: false, thisSession: false, passkeyProviderEnabled: true }],
  "accounts:me": () => ({ username: ACCOUNT, createdAt: 0, passkeys: [] }),
  "accounts:preferences": () => ({ appearance: "dark", tabStyle: "flat" }),
  "accounts:gitIdentity": () => ({ gitUsername: "fixture-author", gitEmail: "author@example.com" }),
  "linkedDevices:list": () => ({ activeWithinMs: 5 * MINUTE, devices: [laptop, thisPhone] }),
  "linkedDevices:history": () => [
    { at: now - 3 * HOUR, event: "request", outcome: "approved", programs: [["jive login"]], approvedBy: { deviceId: "current", name: "Pocket phone" } },
  ],
  "keychain:list": () => ({
    passkeys: [
      { passkeyId: "first", name: "Phone passkey", addedAt: now - 40 * DAY, usedByThisDevice: true },
      { passkeyId: "second", name: "Laptop passkey", addedAt: now - 12 * DAY, usedByThisDevice: false },
    ],
  }),
  "signInRequests:describe": ({ args }) => (args.requestId === "pending" ? { ...signInRequest, status: "pending", expiresAt: Date.now() + 10 * MINUTE } : ABSENT),
  "signInRequests:describeExpired": ({ args }) => (args.requestId === "expired" ? { ...signInRequest, requestedAt: now - 20 * MINUTE } : ABSENT),

  "organizations:list": () => [organizationNamed(ORGANIZATION, false)],
  "organizations:requiredResources": () => [],
  "organizationMemberships:list": () => ({
    role: "owner",
    users: [
      { accountId: "account-1", username: ACCOUNT, role: "owner", you: true },
      { accountId: "account-2", username: TEAMMATE, role: "member", you: false },
    ],
  }),
  "teams:listMemberships": () => ({
    teams: [teamNamed("admin", "Everything in the organization."), teamNamed("design", "Screens and texts."), teamNamed("release", "Publishes packages.")],
    memberships: [
      { account: "account-1", teams: ["admin"] },
      { account: "account-2", teams: ["design", "release"] },
    ],
    callerTeams: ["admin"],
    canManage: true,
  }),
  "keys:sshPublicKey": () => ({ publicKey: SSH_PUBLIC_KEY }),
  "billing:mine": () => ({ required: false, managed: { status: "comingSoon" } }),
  "billing:payer": () => ({ kind: "jive" }),
  "billing:organization": () => billing,

  "pendingGitHostConnections:options": () => [
    {
      system: "github",
      name: "GitHub",
      packageName: "jive-connector-github",
      mount: "github",
      connect: deviceCode,
      resourcePermissions: [{ provider: "git-host", resourceType: "repository", label: "Repositories", description: "Read and write repositories" }],
    },
  ],
  "pendingGitHostConnections:list": () => [
    {
      id: "pending-fixture",
      system: "github",
      mount: "github",
      packageName: "jive-connector-github",
      account: { id: "1", name: ACCOUNT },
      expiresAt: Date.now() + 10 * MINUTE,
    },
  ],
  "pendingGitHostConnections:startSignIn": () => waitingFor("ORG1-2345"),
  "pendingGitHostConnections:pollSignIn": () => waitingFor("ORG1-2345"),
  "pendingGitHostConnections:listRepositories": () => ({
    status: "ok",
    account: { id: "1", name: ACCOUNT },
    repositories: [repositoryNamed("starter-repo", true, "private"), repositoryNamed("studio-site", true, "public"), repositoryNamed("readonly-repo", false, "public")],
  }),

  "connectors:groups": () => connectorGroups,
  "connectors:request": () => ({ warning: "Can read and write repositories." }),
  "connectors:startSignIn": () => waitingFor("FIXT-1111"),
  "connectors:pollSignIn": () => waitingFor("FIXT-1111"),
  "packageIndex:list": ({ args }) => publicIndex(args.kind, ["jive-connector-maple"]),
  "npmTrust:list": () => ({}),

  "workflowView:list": () => [
    {
      name: today.name,
      usesAgents: true,
      usesCode: false,
      registered: {
        version: "v1",
        queued: 2,
        inSteps: 2,
        ends: INSTALLED,
        budgets,
        package: { name: "jive-agentic-workflow-skill-refinement", version: "1.4.0" },
        runLimit: { inProgress: 2, limit: 3, overridden: true, per: { field: "group", limit: 1 } },
      },
    },
    {
      name: "computeCheck",
      usesAgents: false,
      usesCode: true,
      registered: { version: "v1", queued: 0, inSteps: 0, ends: [], budgets: { agents: { inUse: 0, limit: 0 }, cpu: { inUse: 0, limit: 1 } } },
    },
  ],
  "workflowView:workflow": (call) => (textArg(call, "workflow") === today.name ? { graph: running, version: "v1" } : ABSENT),
  "workflowView:activityRuntime": ({ args }) => activityAt(Number(args.asOf)),
  "workflowView:counts": () => ({ lines: [{ line: "step.ab.written>step.judge", tasks: 2 }], steps: [{ step: "judge", tasks: 2 }], ends: INSTALLED, budgets }),
  "workflowView:tasksAt": () => onePage([]),
  "workflowView:stepRuns": (call) => onePage(textArg(call, "step") === "judge" ? JUDGE_RUNS : []),
  "workflowView:stepStats": (call) => (textArg(call, "step") === "judge" ? JUDGE_STATS : NO_STATS),
  "workflowView:task": () => ABSENT,
  "workflowView:workflowPause": () => false,
  "workflowView:spendingLimit": () => ({ limit: { limit: 500, setAt: now - DAY }, reading: { used: 320, readAt: now - MINUTE }, failedSince: ABSENT, holds: false }),
  "workflows:requirements": () => [],
  "proposals:list": (call) =>
    textArg(call, "workflow") === today.name ? [{ workflow: today.name, ref: PROPOSAL, title: "Proposed skill refinement (mock)", source: "mock", updatedAt: 2 }] : [],
  "proposals:get": (call) => {
    const workflow = textArg(call, "workflow");
    return proposedGraphs.has(workflow) && call.args.ref === PROPOSAL
      ? { workflow, ref: PROPOSAL, title: workflow, source: "mock", graph: proposedGraphs.get(workflow), updatedAt: 1 }
      : ABSENT;
  },
  "workflowComments:list": (call) =>
    textArg(call, "workflow") !== today.name
      ? []
      : [
          {
            element: "step:judge",
            conversations: [
              {
                conversation: "comment-1",
                comments: [
                  { id: "comment-1", text: "Who decides when two candidates tie?", author: { kind: "person", account: ACCOUNT }, createdAt: now - HOUR, reactions: [] },
                  {
                    id: "comment-1-reply",
                    text: "🤖: Seen. The judge decides whether a candidate wins.",
                    author: { kind: "agent", agent: "helper" },
                    createdAt: now - 50 * MINUTE,
                    reactions: [],
                  },
                ],
              },
            ],
          },
        ],

  "workflows:list": () => workflowPackages,
  "feedback:listPosts": (call) => onePage(postsOf(textArg(call, "section")) ?? []),
  "feedback:listComments": (call) => onePage(commentsOn(textArg(call, "postId"))),
};

/** The catalog of one workflow package that needs a GitHub repository, with GitHub connected or not (`workflowSetup.e2e.ts`). */
export const workflowSetupAnswers = (connected: boolean): Answers => {
  const packageName = "jive-agentic-workflow-example";
  const resource = (name: string, repository: string) => ({
    name,
    provider: "git-host",
    type: "repository",
    connectorPresent: connected,
    binding: connected ? { connectionId: "fixture-connection", resourceId: "repo:" + repository, resourceName: repository } : ABSENT,
  });
  const repositories = ["acme-org/primary", "acme-org/alternate"].map((name) => ({ type: "repository", id: "repo:" + name, name }));
  const github = {
    ...connector({
      mount: "github",
      name: "GitHub",
      offers: [offer("git-host", "repository", "Repositories")],
      connections: connected
        ? [{ connectionId: "fixture-connection", accountName: "fixture-account", enabled: [{ provider: "git-host", resourceType: "repository" }], resources: repositories }]
        : [],
    }),
    resourceTypes: ["repository"],
  };
  return {
    "connectors:groups": () => groupsOf([github]),
    "packageIndex:list": ({ args }) =>
      args.kind === "workflow" ? [{ name: packageName, kind: "workflow", firstSeenAt: 0, npmUrl: npmPage(packageName) }] : publicIndex(args.kind),
    "dependencies:installAvailability": () =>
      connected ? { available: true } : { available: false, reason: "Needs a git-host account that can write to acme-org/primary" },
    "organizations:workflowCatalog": () => ({
      canManage: true,
      packages: [
        {
          name: packageName,
          npmUrl: npmPage(packageName),
          version: "1.0.0",
          status: "ready",
          workflows: [{ name: "Example", resources: [resource("source", "acme-org/primary"), resource("site", "acme-org/alternate")] }],
        },
      ],
    }),
  };
};
