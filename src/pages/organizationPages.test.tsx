import { afterAll, beforeEach, describe, expect, setSystemTime, test } from "bun:test";
import { ABSENT } from "../testDoubles/absent";
import { openApp, opened, resetApp, servers, TOKEN } from "../testDoubles/drawnApp";
import { nothing, refusing, unreachable, walk } from "../testDoubles/walk";

/** The pages under Organizations, except its workflows, drawn whole in each of their states. */

const NOW = Date.UTC(2026, 10, 30, 12, 0);
const MINUTE = 60_000;

const STUDIO = { name: "studio", codeRepositories: [], convexServer: { hosting: "managed", url: "https://studio.convex.cloud" } };
const BAND = { name: "band", codeRepositories: [], convexServer: { hosting: "selfHosted", url: "https://band.example.com" } };
const BARE = { name: "bare", codeRepositories: [] };
const REPOSITORY = { name: "infrastructure", label: "Infrastructure repository", provider: "git-host", type: "repository", chosen: false };
const OWNER = {
  role: "owner",
  users: [
    { username: "amber-river-stone", role: "owner", you: true },
    { username: "cedar", role: "member", you: false },
    { username: "birch", role: "owner", you: false },
  ],
};

beforeEach(async () => {
  setSystemTime(NOW);
  await resetApp();
  servers.answer("organizations:list", [STUDIO, BAND, BARE]);
  servers.answer("organizations:requiredResources", [{ ...REPOSITORY, chosen: true }]);
  servers.answer("organizationMemberships:list", OWNER);
  servers.answer("packageIndex:list", []);
});
afterAll(() => {
  setSystemTime();
});

const openOrganizations = async () => {
  const app = await openApp();
  await app.press("Organizations");
  return app;
};

describe("the organizations", () => {
  test("are chosen from the strip, over a dimmed page", async () => {
    const app = await openOrganizations();
    await app.press("studio");
    expect(app.tree()).toMatchSnapshot();
    await app.press("band");
    expect(app.tree()).toMatchSnapshot();
    await app.press("band");
    await app.press("+ New");
    expect(app.tree()).toMatchSnapshot();
    await app.close();
  });

  test("wait, can't be read, or are none", async () => {
    servers.fail("organizations:list", new TypeError("Network request failed"));
    const app = await openOrganizations();
    await walk(app, [
      ["out of reach", nothing],
      [
        "none",
        async () => {
          servers.answer("organizations:list", []);
          await app.settle();
        },
      ],
    ]);
  });
});

describe("a new organization", () => {
  beforeEach(() => {
    servers.answer("organizations:list", []);
    servers.answer("billing:mine", { required: false, managed: { status: "comingSoon" } });
  });

  test("on the person's own server is created and opens", async () => {
    servers.reply("organizations:create", refusing("That name is taken."));
    const app = await openOrganizations();
    await walk(app, [
      ["self-hosted", () => app.press("Self-hosted")],
      [
        "not created",
        async () => {
          await app.type("Name", " band ");
          await app.type("Server address", " https://band.example.com ");
          await app.type("Admin key", " fixture-key ");
          await app.press("Create");
        },
      ],
      [
        "created",
        async () => {
          servers.reply("organizations:create", async () => ({ name: "band", convexServer: BAND.convexServer }));
          await app.press("Create");
        },
      ],
      [
        "opened once the account is in it",
        async () => {
          servers.answer("organizations:list", [BAND]);
          await app.settle();
        },
      ],
    ]);
    const sent = { sessionToken: TOKEN, name: "band", convexServer: { hosting: "selfHosted", url: "https://band.example.com", adminKey: "fixture-key" } };
    expect(servers.callsOf("organizations:create")).toEqual([sent, sent]);
  });

  test("on a server Jive makes waits for a card", async () => {
    servers.answer("billing:mine", { required: true, managed: { status: "needsBilling" }, server: "https://billing.convex.cloud" });
    servers.answer("billing:card", ABSENT);
    servers.reply("billing:setupCard", unreachable);
    const app = await openOrganizations();
    await walk(app, [
      ["no card", nothing],
      ["Stripe can't be opened", () => app.press("Add card")],
      [
        "Stripe opened",
        async () => {
          servers.reply("billing:setupCard", async () => ({ url: "https://stripe.example.com/setup" }));
          await app.press("Add card");
        },
      ],
      [
        "a failed payment",
        async () => {
          servers.answer("billing:mine", { required: true, managed: { status: "paymentFailed" }, status: "paymentFailed" });
          await app.settle();
        },
      ],
      [
        "a saved card",
        async () => {
          servers.answer("billing:card", { brand: "visa", last4: "4242", expMonth: 8, expYear: 2029 });
          servers.answer("billing:mine", { required: true, managed: { status: "allowed" }, status: "cardOnFile", server: "https://billing.convex.cloud" });
          await app.settle();
        },
      ],
    ]);
    expect(opened).toEqual(["https://stripe.example.com/setup"]);
    expect(servers.callsOf("billing:setupCard")).toEqual([{ returnUrl: "https://jive.sh/" }, { returnUrl: "https://jive.sh/" }]);
  });

  test("a card can't be added while billing names no server", async () => {
    servers.answer("billing:mine", { required: true, managed: { status: "needsBilling" } });
    const app = await openOrganizations();
    await walk(app, [["billing unavailable", () => app.press("Add card")]]);
  });
});

const CONNECT = { inputs: [], steps: [{ kind: "device-code" }, { kind: "done" }] };
const OFFER = { provider: "git-host", resourceType: "repository", label: "Repositories", description: "Its repositories", permissions: [] };
const GITHUB = {
  mount: "github",
  system: "github",
  name: "GitHub",
  connectHosts: ["app"],
  connect: CONNECT,
  resourceTypes: ["repository"],
  offers: [OFFER],
  connections: [],
};
const account = (connectionId: string, accountName: unknown) => ({ connectionId, accountName, resources: ABSENT, enabled: [OFFER] });
const groups = (...connectors: ReadonlyArray<object>) => ({ canConnect: true, categories: [{ kind: "git-host", name: "Git host", connectors }] });
const WAITING = {
  status: "waiting",
  requestId: "r1",
  step: { kind: "device-code", verificationUrl: "https://example.com/device", userCode: "ABCD-1234", expiresAt: NOW + 10 * MINUTE, pollAfterMs: 5 * MINUTE },
};

describe("the resources an organization requires", () => {
  beforeEach(() => {
    servers.answer("organizations:list", [STUDIO]);
    servers.answer("organizations:requiredResources", [REPOSITORY]);
  });

  test("are asked of an owner, connector by connector, until each is chosen", async () => {
    servers.answer(
      "connectors:groups",
      groups(GITHUB, { ...GITHUB, mount: "gitea", system: "gitea", name: "Gitea", connections: [account("gitea:one", "first"), account("gitea:two", ABSENT)] }),
    );
    servers.reply("connectors:startSignIn", async () => WAITING);
    const app = await openOrganizations();
    await walk(app, [
      ["choosing a connector", nothing],
      ["the connectors", () => app.press("Connector")],
      ["one with accounts", () => app.press("Gitea")],
      ["its accounts", () => app.press("Connected account")],
      [
        "one without accounts",
        async () => {
          await app.press("Connector");
          await app.press("GitHub");
        },
      ],
      ["signing in", () => app.press("Connect GitHub")],
      [
        "its page can't be opened, its code copied",
        async () => {
          await app.press("Open GitHub");
          await app.press("Copy code");
        },
      ],
      ["given up", () => app.press("Back")],
      [
        "refused",
        async () => {
          servers.reply("connectors:startSignIn", async () => ({ status: "refused", reason: "denied" }));
          await app.press("Connect GitHub");
        },
      ],
    ]);
    expect(opened).toEqual(["org.mozilla.firefox: https://example.com/device", "copied ABCD-1234"]);
    const started = { mount: "github", inputs: {}, requested: [{ provider: "git-host", resourceType: "repository" }] };
    expect(servers.callsOf("connectors:startSignIn")).toEqual([started, started]);
  });

  test.each([
    { name: "names another connector's account", reply: { status: "completed", step: { kind: "done", connectionId: "gitea:one" } } },
    {
      name: "is done another way than declared",
      reply: { ...WAITING, step: { kind: "oauth-pkce", authorizationUrl: "https://example.com/approve", expiresAt: NOW + MINUTE, pollAfterMs: 1 } },
    },
    { name: "sends the person to an address that isn't https", reply: { ...WAITING, step: { ...WAITING.step, verificationUrl: "http://example.com/device" } } },
    {
      name: "sends the person to an address with credentials",
      reply: { ...WAITING, step: { ...WAITING.step, verificationUrlComplete: "https://someone:secret@example.com/device" } },
    },
    { name: "is out of reach", reply: ABSENT },
  ])("a sign-in that $name connects nothing", async ({ name, reply }) => {
    servers.answer("connectors:groups", groups(GITHUB));
    servers.reply("connectors:startSignIn", reply === ABSENT ? unreachable : async () => reply);
    const app = await openOrganizations();
    await walk(app, [[name, () => app.press("Connect GitHub")]]);
    expect(servers.callsOf("connectors:repositoryChoices")).toEqual([]);
    expect(opened).toEqual([]);
  });

  test("a sign-in that nobody approves in time ends", async () => {
    servers.answer("connectors:groups", groups(GITHUB));
    servers.reply("connectors:startSignIn", async () => ({ ...WAITING, step: { ...WAITING.step, pollAfterMs: 10 } }));
    // As on a phone that slept, whose own timer for the end hasn't run yet.
    servers.reply("connectors:pollSignIn", async () => {
      setSystemTime(NOW + 11 * MINUTE);
      return { ...WAITING, step: { ...WAITING.step, pollAfterMs: 10 } };
    });
    const app = await openOrganizations();
    await walk(app, [
      [
        "too late",
        async () => {
          await app.press("Connect GitHub");
          await Bun.sleep(60);
          await app.settle();
        },
      ],
    ]);
    expect(servers.callsOf("connectors:pollSignIn").length).toBe(1);
  });

  test("are chosen from what the account reaches, and Jive checks the choice", async () => {
    servers.answer("connectors:groups", groups({ ...GITHUB, connections: [account("github:one", "first")] }));
    servers.reply("connectors:repositoryChoices", async () => ({ status: "refused", reason: "Sign in again" }));
    servers.reply("organizations:chooseRequiredResource", async () => ({ status: "refused", reason: "That repository isn't reachable." }));
    const app = await openOrganizations();
    await walk(app, [
      ["one connector with one account", nothing],
      ["its repositories can't be read", () => app.press("Continue")],
      [
        "its repositories",
        async () => {
          servers.reply("connectors:repositoryChoices", async () => ({
            status: "listed",
            repositories: [{ id: "7", name: "studio/infra", defaultBranch: "main" }],
          }));
          await app.press("Retry");
        },
      ],
      [
        "one picked",
        async () => {
          await app.press("Repository");
          await app.press("studio/infra");
        },
      ],
      ["the choice refused", () => app.press("Choose")],
      [
        "the choice recorded",
        async () => {
          servers.reply("organizations:chooseRequiredResource", async () => ({ status: "recorded", repository: { owner: "studio", name: "infra" } }));
          servers.answer("organizations:requiredResources", [{ ...REPOSITORY, chosen: true }]);
          await app.press("Choose");
        },
      ],
    ]);
    const asked = { resource: "infrastructure", connection: "github:one" };
    expect(servers.callsOf("connectors:repositoryChoices")).toEqual([asked, asked]);
    const chosen = { sessionToken: TOKEN, name: "studio", resource: "infrastructure", connection: "github:one", instance: "7" };
    expect(servers.callsOf("organizations:chooseRequiredResource")).toEqual([chosen, chosen]);
  });

  test.each([
    { name: "a member is asked nothing", users: { ...OWNER, role: "member" }, catalog: groups(GITHUB) },
    { name: "an owner who may not connect", users: OWNER, catalog: { ...groups(GITHUB), canConnect: false } },
    { name: "no connector offers it", users: OWNER, catalog: groups() },
  ])("$name", async ({ name, users, catalog }) => {
    servers.answer("organizationMemberships:list", users);
    servers.answer("connectors:groups", catalog);
    const app = await openOrganizations();
    await walk(app, [[name, nothing]]);
  });

  test("say when the organization's server can't be read", async () => {
    servers.fail("connectors:groups", new TypeError("Network request failed"));
    const app = await openOrganizations();
    await walk(app, [
      ["out of reach", nothing],
      ["tried again", () => app.press("Retry")],
    ]);
  });

  test("do not stack over an open connector page", async () => {
    servers.answer("connectors:groups", groups(GITHUB));
    const app = await openOrganizations();
    expect(app.texts()).toContain("Infrastructure repository");
    await app.press("Open GitHub, Not connected");
    expect(app.texts()).not.toContain("Infrastructure repository");
    expect(app.texts()).toContain("No accounts connected.");
    await app.press("Back to Connectors");
    expect(app.texts()).toContain("Infrastructure repository");
    await app.close();
  });
});

describe("Users", () => {
  test("lets an owner change roles, remove and add", async () => {
    for (const name of ["setRole", "remove", "add"]) servers.reply("organizationMemberships:" + name, async () => ABSENT);
    servers.answer("organizationMemberships:list", { ...OWNER, users: OWNER.users.slice(0, 2) });
    const app = await openOrganizations();
    await walk(app, [
      ["the users", () => app.press("Users")],
      ["removing one", () => app.press("Remove cedar")],
      ["kept", () => app.press("Cancel")],
      [
        "a role that can't be changed",
        async () => {
          servers.reply("organizationMemberships:setRole", refusing("Only an owner can do that."));
          await app.press("Make cedar Owner");
        },
      ],
      [
        "a user nobody has",
        async () => {
          servers.reply("organizationMemberships:add", refusing("No account has that username."));
          await app.type("Username", " elm ");
          await app.pressLast("Owner");
          await app.press("Add");
        },
      ],
      [
        "added",
        async () => {
          servers.reply("organizationMemberships:add", async () => ABSENT);
          await app.press("Add");
        },
      ],
      [
        "removed",
        async () => {
          await app.press("Remove cedar");
          await app.press("Remove cedar for good");
        },
      ],
    ]);
    expect(servers.calls.filter(({ name }) => name.startsWith("organizationMemberships:"))).toEqual([
      { name: "organizationMemberships:setRole", args: { sessionToken: TOKEN, name: "studio", username: "cedar", role: "owner" } },
      { name: "organizationMemberships:add", args: { sessionToken: TOKEN, name: "studio", username: "elm", role: "owner" } },
      { name: "organizationMemberships:add", args: { sessionToken: TOKEN, name: "studio", username: "elm", role: "owner" } },
      { name: "organizationMemberships:remove", args: { sessionToken: TOKEN, name: "studio", username: "cedar" } },
    ]);
  });

  test("shows a member who is in it, and nothing to change", async () => {
    servers.answer("organizationMemberships:list", { ...OWNER, role: "member" });
    const app = await openOrganizations();
    await walk(app, [["a member", () => app.press("Users")]]);
  });

  test("goes back to the organizations when the person leaves", async () => {
    servers.reply("organizationMemberships:remove", async () => ABSENT);
    const app = await openOrganizations();
    await app.press("Users");
    await app.press("Remove amber-river-stone");
    await app.press("Remove amber-river-stone for good");
    expect(app.tree()).toContain(`"aria-label":"Connectors","aria-selected":true`);
    await app.close();
  });

  test("says when they can't be read", async () => {
    servers.fail("organizationMemberships:list", new TypeError("Network request failed"));
    const app = await openOrganizations();
    await walk(app, [["out of reach", () => app.press("Users")]]);
  });
});

describe("Billing", () => {
  const TIERS = [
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
  ];
  const METRICS = [
    { key: "database-io", label: "Database I/O", unit: "GB", used: 12.6, warning: 12, limit: 15 },
    { key: "function-calls", label: "Function calls", unit: "calls", used: 3_200_000, warning: 6_400_000, limit: 8_000_000 },
    { key: "data-egress", label: "Data egress", unit: "GB", used: 15.4, warning: 12, limit: 15 },
    { key: "query-mutation-compute", label: "Query and mutation compute", unit: "GB-hours", warning: 64, limit: 80 },
  ];
  const LINES = [
    { label: "Function calls", unit: "calls", value: 3_200_000, included: 25_000_000, projectedValue: 6_400_000, projectedCost: 0 },
    { label: "File storage", unit: "GB" },
    { label: "AI Gateway", unit: "USD", value: 1.25, projectedValue: 38.75, projectedCost: 38.75 },
  ];
  const COMPLETE = {
    status: "measured",
    complete: true,
    sampledAt: Date.UTC(2026, 10, 15, 12, 0),
    metrics: METRICS,
    lines: LINES,
    monthEndsAt: Date.UTC(2026, 11, 1),
    prices: { plan: "Pro", readOn: "2026-11-01", url: "https://example.com/prices" },
  };
  const MEASURED = { ...COMPLETE, complete: false, projectedCost: 38.75 };
  const MANAGED_SUMMARY = (usage: unknown, limitsSync: unknown = { status: "synced", syncedAt: Date.UTC(2026, 10, 15, 12, 0) }) => ({
    hosting: "managed",
    tier: "pro",
    tiers: TIERS,
    limitsSync,
    usage,
  });

  test("shows active tier, usage vs limits, tier comparison, payer and card", async () => {
    servers.answer("billing:organization", MANAGED_SUMMARY(MEASURED));
    servers.answer("billing:payer", { kind: "account", username: "amber-river-stone", you: true });
    servers.answer("billing:mine", { required: true, managed: { status: "allowed" }, status: "cardOnFile", server: "https://billing.convex.cloud" });
    servers.answer("billing:card", { brand: "visa", last4: "4242", expMonth: 8, expYear: 2029 });
    servers.reply("billing:manageCard", unreachable);
    const app = await openOrganizations();
    await app.press("Billing");
    const rendered = app.tree();
    expect(rendered).toContain("✓ Pro");
    expect(rendered).toContain("✓ Limits synced to Convex");
    expect(rendered).toContain("12.6 GB / 15 GB");
    expect(rendered).toContain("⚠ Approaching limit · 84%");
    expect(rendered).toContain("✕ Limit reached · 103%");
    expect(rendered).toContain("Limits per tier");
    expect(rendered).toContain("✓ Current");
    expect(rendered).toContain("Free");
    expect(rendered).toContain("Scale");
    expect(rendered).toContain("50 GB / month");
    await app.press("Prices");
    expect(opened).toEqual(["https://example.com/prices"]);
    await app.press("Update card");
    servers.answer("billing:mine", {
      required: true,
      managed: { status: "paymentFailed" },
      status: "paymentFailed",
      server: "https://billing.convex.cloud",
    });
    await app.settle();
    expect(app.tree()).toContain("⚠ Payment failed");
    await app.close();
  });

  test.each([
    { name: "complete month without projected cost", billing: MANAGED_SUMMARY(COMPLETE), payer: { kind: "jive" }, expects: "Limits per tier" },
    {
      name: "usage temporarily unavailable",
      billing: MANAGED_SUMMARY({ status: "unavailable" }),
      payer: { kind: "account", username: "cedar", you: false },
      expects: "Temporarily unavailable",
    },
    {
      name: "usage loading before first sample",
      billing: MANAGED_SUMMARY({ status: "loading" }, { status: "pending" }),
      payer: { kind: "jive" },
      expects: "Waiting for the first usage sample from Convex",
    },
    { name: "for owners only still shows tier limits", billing: MANAGED_SUMMARY({ status: "ownersOnly" }), payer: { kind: "none" }, expects: "Owners only" },
    {
      name: "sync failure shown cleanly",
      billing: MANAGED_SUMMARY(COMPLETE, { status: "failed", attemptedAt: 1, reason: "HTTP 503" }),
      payer: { kind: "jive" },
      expects: "Convex usage-limit sync failed",
    },
    { name: "self-hosted server", billing: { hosting: "selfHosted" }, payer: { kind: "none" }, expects: "Self-hosted" },
    { name: "no server", billing: { hosting: "none" }, payer: { kind: "none" }, expects: "No Convex server is configured" },
  ])("$name", async ({ billing, payer, expects }) => {
    servers.answer("billing:organization", billing);
    servers.answer("billing:payer", payer);
    const app = await openOrganizations();
    await app.press("Billing");
    expect(app.tree()).toContain(expects);
    await app.close();
  });

  test("shows actionable error copy with Retry and never bare Failed", async () => {
    servers.fail("billing:organization", new TypeError("Network request failed"));
    const app = await openOrganizations();
    await app.press("Billing");
    const rendered = app.tree();
    expect(rendered).toContain("Couldn't load organization billing");
    expect(rendered).toContain("Retry");
    expect(rendered).not.toContain(`"Failed"`);
    await app.close();
  });
});

describe("Connectors", () => {
  test("installs a published one, and shows its commit", async () => {
    servers.answer("connectors:groups", {
      canConnect: true,
      categories: [
        {
          kind: "git-host",
          name: "Git host",
          connectors: [
            { ...GITHUB, connections: [account("github:one", "first")], repositories: [{ id: "7", name: "studio/infra", connectionId: "github:one" }] },
          ],
        },
      ],
    });
    servers.answer("packageIndex:list", [{ name: "jive-connector-gitea", kind: "connector", firstSeenAt: 1, npmUrl: "https://example.com" }]);
    servers.reply("dependencies:installAvailability", async () => ({ available: true }));
    servers.answer("dependencies:additions", { status: "read", additions: [] });
    servers.reply("dependencies:add", async () => ({ status: "needsGitHost", reason: "Needs a git-host account that can write to studio/infra" }));
    const app = await openOrganizations();
    await walk(app, [
      ["the connectors", nothing],
      ["one that isn't installed", () => app.press("Open gitea, Not installed")],
      ["not installed", () => app.press("+ Install connector")],
      [
        "installed",
        async () => {
          servers.reply("dependencies:add", async () => ({
            status: "committed",
            package: "jive-connector-gitea",
            version: "1.2.3",
            commit: "0123456789abcdef0123456789abcdef01234567",
            repository: "studio/infra",
          }));
          await app.press("+ Install connector");
        },
      ],
      ["its commit opened", () => app.press("0123456")],
      [
        "deployed",
        async () => {
          servers.answer("dependencies:additions", {
            status: "read",
            additions: [
              {
                package: "jive-connector-gitea",
                kind: "connector",
                version: "1.2.3",
                commit: "0123456789abcdef0123456789abcdef01234567",
                repository: "studio/..",
                addedBy: "amber",
                addedAt: NOW,
                deployed: true,
              },
            ],
          });
          await app.settle();
        },
      ],
    ]);
    expect(opened).toEqual(["https://github.com/studio/infra/commit/0123456789abcdef0123456789abcdef01234567"]);
  });

  test.each([
    { name: "a refusal of the owner's rights", reason: "Only an owner can add packages." },
    { name: "a repository with two accounts", reason: "Choose one GitHub account first" },
    { name: "a pipeline that can't prepare its lock", reason: "The pipeline's frozen install fails" },
    { name: "another refusal", reason: "Something else" },
  ])("says why one wasn't installed: $name", async ({ name, reason }) => {
    servers.answer("connectors:groups", {
      canConnect: true,
      categories: [
        {
          kind: "git-host",
          name: "Git host",
          connectors: [
            { ...GITHUB, connections: [account("github:one", "first")], repositories: [{ id: "7", name: "studio/infra", connectionId: "github:one" }] },
          ],
        },
      ],
    });
    servers.answer("packageIndex:list", [{ name: "jive-connector-gitea", kind: "connector", firstSeenAt: 1, npmUrl: "https://example.com" }]);
    servers.reply("dependencies:installAvailability", async () => ({ available: true }));
    servers.answer("dependencies:additions", { status: "read", additions: [] });
    servers.reply("dependencies:add", async () => ({ status: "refused", reason }));
    const app = await openOrganizations();
    await app.press("Open gitea, Not installed");
    await walk(app, [[name, () => app.press("+ Install connector")]]);
  });

  test("signs in to an installed one for what is ticked", async () => {
    servers.answer("connectors:groups", groups({ ...GITHUB, connections: [account("github:one", "first")] }));
    servers.answer("connectors:request", { warning: "It can read and write repositories." });
    servers.reply("connectors:startSignIn", async () => ({ ...WAITING, step: { ...WAITING.step, pollAfterMs: 20 } }));
    servers.reply("connectors:pollSignIn", async () => ({ status: "completed", step: { kind: "done", connectionId: "github:two" } }));
    const app = await openOrganizations();
    await walk(app, [
      ["the connected one", () => app.press("Open GitHub first, Connected")],
      ["a resource ticked", () => app.tick("Repositories")],
      [
        "signed in",
        async () => {
          await app.press("Save & reconnect");
          await Bun.sleep(40);
          await app.settle();
        },
      ],
    ]);
    expect(servers.callsOf("connectors:pollSignIn")).toEqual([{ mount: "github", requestId: "r1" }]);
  });
});
