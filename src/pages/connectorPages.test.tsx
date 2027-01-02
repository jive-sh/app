import { afterAll, afterEach, beforeEach, describe, expect, setSystemTime, test } from "bun:test";
import { Option } from "effect";
import { holds } from "../appUpdate/holds";
import { ConvexError } from "../convex/functions";
import { keystore } from "../testDoubles/phone";
import { ABSENT } from "../testDoubles/absent";
import { arrival, firefox, links, openApp, opened, platform, resetApp, returnToApp, servers, sites, TOKEN, type DrawnApp } from "../testDoubles/drawnApp";
import { nothing, refusing, unanswered, unreachable, walk } from "../testDoubles/walk";

/** An organization's Connectors tab, drawn whole in each of its states. */

const NOW = Date.UTC(2026, 10, 30, 12, 0);
const MINUTE = 60_000;

const STUDIO = { name: "studio", codeRepositories: [], convexServer: { hosting: "managed", url: "https://studio.convex.cloud" } };

const REPOSITORIES = {
  provider: "git-host",
  resourceType: "repository",
  label: "Repositories",
  description: "Its repositories",
  permissions: ["read", "write"],
};
const SITES = { provider: "static-site-host", resourceType: "site", label: "Sites", description: "Its sites", permissions: ["deploy"] };
const CONNECT = { inputs: [], steps: [{ kind: "device-code" }, { kind: "done" }] };
const GITHUB = {
  mount: "github",
  system: "github",
  name: "GitHub",
  connectHosts: ["app"],
  connect: CONNECT,
  resourceTypes: ["repository"],
  offers: [REPOSITORIES, SITES],
  connections: [],
};
const account = (connectionId: string, accountName: unknown, more: object = {}) => ({
  connectionId,
  accountName,
  resources: ABSENT,
  enabled: [REPOSITORIES],
  ...more,
});
/** A connector that offers no resources to choose. */
const JIRA = { mount: "jira", system: "jira", name: "Jira", connectHosts: ["app"], connect: CONNECT, resourceTypes: [], offers: [], connections: [] };
const listed = (connectors: ReadonlyArray<object>, more: object = {}) =>
  servers.answer("connectors:groups", { canConnect: true, categories: [{ kind: "git-host", name: "Git host", connectors }], ...more });
const packageNamed = (name: string, kind: string) => ({ name, kind, firstSeenAt: 1, npmUrl: "https://example.com" });

const WAITING = {
  status: "waiting",
  requestId: "r1",
  step: { kind: "device-code", verificationUrl: "https://example.com/device", userCode: "ABCD-1234", expiresAt: NOW + 10 * MINUTE, pollAfterMs: 5 * MINUTE },
};
const signedInTo = (connectionId: string) => async () => ({ status: "completed", step: { kind: "done", connectionId } });

beforeEach(async () => {
  setSystemTime(NOW);
  await resetApp();
  servers.answer("organizations:list", [STUDIO]);
  servers.answer("organizations:requiredResources", []);
  servers.answer("packageIndex:list", []);
  servers.answer("connectors:request", { warning: "It can read and write repositories." });
});
afterAll(() => {
  setSystemTime();
});

const openConnectors = async (): Promise<DrawnApp> => {
  const app = await openApp();
  await app.press("Organizations");
  return app;
};

describe("the connectors", () => {
  test("are listed once each, with every account and its status, and what isn't installed", async () => {
    servers.answer("connectors:groups", {
      canConnect: true,
      categories: [
        {
          kind: "git-host",
          name: "Git host",
          connectors: [
            { ...GITHUB, connections: [account("github:one", "first"), account("github:two", ABSENT, { status: { _tag: "SignInExpired" } })] },
            JIRA,
            { ...JIRA, mount: "jira2" },
          ],
        },
        { kind: "static-site-host", name: "Static site host", connectors: [GITHUB] },
      ],
    });
    servers.answerWith("packageIndex:list", ({ kind }) =>
      kind === "resource-provider"
        ? [packageNamed("jive-resource-provider-git-host", "resource-provider")]
        : kind === "abstraction"
          ? [packageNamed("jive-abstract-connector-static-site-host", "abstraction")]
          : [
              "jive-connector-gitea",
              "jive-connector-github",
              "jive-connector-git-host-gitlab",
              "jive-connector-static-site-host-pages",
              "jive-connector-",
              "elsewhere",
            ].map((name) => packageNamed(name, "connector")),
    );
    const app = await openConnectors();
    await walk(app, [
      ["the list", nothing],
      ["one", () => app.press("Open GitHub")],
      ["its other account", () => app.press("github:two, Sign-in expired")],
      ["back to connector detail", () => app.press("Back to GitHub")],
      ["back", () => app.press("Back to Connectors")],
      ["that account from the list", () => app.press("Open GitHub github:two, Sign-in expired")],
      [
        "one of the same name",
        async () => {
          await app.press("Back to GitHub");
          await app.press("Back to Connectors");
          await app.press("Open Jira (jira2), Not connected");
        },
      ],
      [
        "one that isn't installed",
        async () => {
          await app.press("Back to Connectors");
          await app.press("Open gitea, Not installed");
        },
      ],
    ]);
  });

  test("are none, or wait", async () => {
    listed([]);
    servers.forget("packageIndex:list");
    const app = await openConnectors();
    await walk(app, [
      ["waiting", nothing],
      [
        "none",
        async () => {
          servers.answer("packageIndex:list", []);
          await app.settle();
        },
      ],
    ]);
  });

  test.each([
    { name: "the organization's server", query: "connectors:groups" },
    { name: "the index", query: "packageIndex:list" },
  ])("say when $name can't be read", async ({ name, query }) => {
    listed([GITHUB]);
    servers.fail(query, new TypeError("Network request failed"));
    const app = await openConnectors();
    await walk(app, [[name, nothing]]);
  });

  test("leave out the skill-sync connector, unless the organization installed it", async () => {
    listed([JIRA]);
    servers.answer(
      "packageIndex:list",
      ["jive-connector-gitea", "jive-connector-skill-sync"].map((name) => packageNamed(name, "connector")),
    );
    const app = await openConnectors();
    expect(app.pressable()).toContain("Open gitea, Not installed");
    expect(app.pressable().filter((name) => name.includes("skill-sync"))).toEqual([]);
    listed([JIRA, { ...JIRA, mount: "skill-sync", system: "skill-sync", name: "Skill Sync" }]);
    await app.settle();
    await app.press("Open Skill Sync, Not connected");
    expect(app.pressable()).toContain("Connect");
    await app.close();
  });

  test("keep a page open whose package was installed meanwhile", async () => {
    listed([JIRA]);
    servers.answer("packageIndex:list", [packageNamed("jive-connector-github", "connector")]);
    const app = await openConnectors();
    await walk(app, [
      ["not installed", () => app.press("Open github, Not installed")],
      [
        "installed",
        async () => {
          listed([GITHUB, JIRA]);
          await app.settle();
        },
      ],
      [
        "installed twice, so nobody knows which",
        async () => {
          listed([GITHUB, { ...GITHUB, mount: "github2" }, JIRA]);
          await app.settle();
        },
      ],
    ]);
  });
});

describe("one that isn't installed", () => {
  beforeEach(() => {
    servers.answer("packageIndex:list", [packageNamed("jive-connector-gitea", "connector")]);
    servers.answer("dependencies:additions", { status: "read", additions: [] });
  });

  test("offers a member nothing, and asks its server nothing", async () => {
    listed([], { canConnect: false });
    const app = await openConnectors();
    await walk(app, [["a member", () => app.press("Open gitea, Not installed")]]);
    expect(servers.callsOf("dependencies:installAvailability")).toEqual([]);
    expect(servers.asked.some(({ name }) => name === "dependencies:additions")).toBe(false);
  });

  test.each([
    { name: "the organization blocks it", more: { installBlocked: "Installs are paused" }, availability: unreachable },
    { name: "no account can write to the repository", more: {}, availability: async () => ({ available: false, reason: "Needs a git-host account" }) },
  ])("can't be installed while $name", async ({ name, more, availability }) => {
    listed([GITHUB], more);
    servers.reply("dependencies:installAvailability", availability);
    const app = await openConnectors();
    await walk(app, [[name, () => app.press("Open gitea, Not installed")]]);
    expect(servers.callsOf("dependencies:add")).toEqual([]);
  });

  test("says an install wasn't confirmed, until its commit shows that it happened", async () => {
    const UNCONFIRMED =
      "Jive’s server didn’t confirm this in time. It may still have gone through. Look for its commit in the organization’s repository before you try again.";
    listed([GITHUB]);
    servers.reply("dependencies:installAvailability", async () => ({ available: true }));
    servers.reply("dependencies:add", unanswered("dependencies:add"));
    const app = await openConnectors();
    await app.press("Open gitea, Not installed");
    await app.press("+ Install connector");
    expect(app.texts()).toContain(UNCONFIRMED);
    const added = { package: "jive-connector-gitea", version: "1.0.0", commit: "0123456789abcdef0123456789abcdef01234567", repository: "studio/infra" };
    servers.answer("dependencies:additions", {
      status: "read",
      additions: [{ ...added, kind: "connector", addedBy: "amber", addedAt: NOW, deployed: false }],
    });
    await app.settle();
    expect(app.texts()).toContain("Deploying");
    expect(app.texts()).not.toContain(UNCONFIRMED);
    await app.close();
  });
});

describe("a connector's resources", () => {
  test("are granted by what is ticked, once the connector says what that allows", async () => {
    listed([GITHUB]);
    servers.forget("connectors:request");
    servers.reply("connectors:startSignIn", async () => WAITING);
    const app = await openConnectors();
    await walk(app, [
      ["empty detail screen", () => app.press("Open GitHub, Not connected")],
      ["new connection, none ticked", () => app.press("Connect")],
      ["one ticked, its warning not read yet", () => app.tick("Repositories")],
      [
        "its warning can't be read",
        async () => {
          servers.fail("connectors:request", new TypeError("Network request failed"));
          await app.settle();
        },
      ],
      [
        "its warning",
        async () => {
          servers.answer("connectors:request", { warning: "It can read and write repositories." });
          await app.settle();
        },
      ],
      ["both ticked", () => app.tick("Sites")],
      ["one unticked", () => app.tick("Sites")],
      ["signing in", () => app.press("Continue")],
      ["given up", () => app.press("Cancel")],
      ["none ticked again", () => app.tick("Repositories")],
    ]);
    expect(servers.callsOf("connectors:startSignIn")).toEqual([
      { mount: "github", inputs: {}, requested: [{ provider: "git-host", resourceType: "repository" }] },
    ]);
    expect(servers.asked.filter(({ name }) => name === "connectors:request").map(({ args }) => args)).toContainEqual({
      mount: "github",
      requested: [
        { provider: "git-host", resourceType: "repository" },
        { provider: "static-site-host", resourceType: "site" },
      ],
    });
  });

  test("say what a new sign-in stops, and show what the account reaches", async () => {
    listed([
      {
        ...GITHUB,
        connections: [
          account("github:one", "first", {
            enabled: [REPOSITORIES, SITES],
            resources: [
              { type: "repository", id: "7", name: "studio/infra" },
              { provider: "git-host", resourceType: "repository" },
            ],
          }),
        ],
      },
    ]);
    servers.reply("connectors:startSignIn", signedInTo("github:two"));
    const app = await openConnectors();
    await walk(app, [
      ["the detail view", () => app.press("Open GitHub")],
      ["the account", () => app.press("first, Connected")],
      [
        "one of its two ticked",
        async () => {
          await app.press("Edit");
          await app.tick("Repositories");
        },
      ],
      [
        "signed in to another account",
        async () => {
          listed([{ ...GITHUB, connections: [account("github:one", "first"), account("github:two", "second", { enabled: [SITES] })] }]);
          await app.press("Save & reconnect");
        },
      ],
    ]);
  });

  test("of an account an older server lists are what it reaches", async () => {
    const { offers: _, ...older } = GITHUB;
    listed([
      {
        ...older,
        connections: [{ connectionId: "github:one", accountName: "first", resources: [REPOSITORIES, { type: "repository", id: "7", name: "studio/infra" }] }],
      },
    ]);
    const app = await openConnectors();
    await walk(app, [["the account", () => app.press("Open GitHub first, Connected")]]);
  });

  test("can't be ticked by a member, who signs in to nothing", async () => {
    listed(
      [
        {
          ...GITHUB,
          connections: [account("github:one", "first")],
          repositories: [
            { id: "7", name: "studio/infra", connectionId: "github:one" },
            { id: "8", name: "studio/site", connectionId: ABSENT },
          ],
        },
      ],
      { canConnect: false },
    );
    const app = await openConnectors();
    await app.press("Open GitHub first, Connected");
    expect(app.page()).not.toContain("checkbox {");
    expect(app.pressable()).not.toContain("Edit");
    await walk(app, [["a member", nothing]]);
    expect(servers.asked.some(({ name }) => name === "connectors:request")).toBe(false);
  });

  test.each([
    { name: "no way to connect", more: { connect: ABSENT } },
    { name: "its sign-in in the extension only", more: { connectHosts: ["extension"] } },
    { name: "an unsupported sign-in step", more: { connect: { inputs: [], steps: [{ kind: "unknown" }, { kind: "done" }] } } },
  ])("can't be signed in for with $name", async ({ name, more }) => {
    listed([
      { ...GITHUB, ...more },
      { ...JIRA, ...more },
    ]);
    const app = await openConnectors();
    await walk(app, [
      [name, () => app.press("Open GitHub, Not connected")],
      [
        name + ", without resources",
        async () => {
          await app.press("Back to Connectors");
          await app.press("Open Jira, Not connected");
        },
      ],
    ]);
  });
});

describe("connection types", () => {
  const personal = { ...CONNECT, id: "personal-account", label: "Personal account", description: "Sign in as yourself." };
  const installation = {
    ...CONNECT,
    id: "jive-app",
    label: "Jive GitHub App",
    description: "Install for an organization.",
    inputs: [{ name: "organization", input: { _tag: "FreeText" } }],
  };
  const github = { ...GITHUB, connect: ABSENT, connectOptions: [personal, installation] };
  const requested = [{ provider: "git-host", resourceType: "repository" }];

  test("shows each account's type and reconnects with its recorded method", async () => {
    listed([{ ...github, connections: [account("github:1", "owner", { method: personal.id }), account("github:2", "studio", { method: installation.id })] }]);
    servers.reply("connectors:startSignIn", async () => WAITING);
    const app = await openConnectors();
    expect(app.texts()).toContain("· Personal account");
    expect(app.texts()).toContain("· Jive GitHub App");
    await app.press("Open GitHub");
    expect(app.texts()).toContain(personal.label);
    expect(app.texts()).toContain(installation.label);
    expect(app.texts()).not.toContain("Unavailable");
    expect(app.pressable()).toContain("+ Add connection");
    await app.press("studio, Connected");
    expect(app.texts()).toContain(installation.label);
    expect(app.pressable()).not.toContain("Connection type");
    await app.press("Edit");
    expect(app.pressable()).not.toContain("Connection type");
    await app.press("Continue");
    await app.type("Organization", "studio");
    await app.press("Save & reconnect");
    const request = { mount: "github", method: installation.id, requested };
    expect(servers.asked.filter(({ name }) => name === "connectors:request").map(({ args }) => args)).toContainEqual(request);
    expect(servers.callsOf("connectors:startSignIn")).toEqual([{ ...request, inputs: { organization: "studio" } }]);
    await app.close();
  });

  test("lists accounts by name, tells those with the same name apart, and opens the one pressed by its ID", async () => {
    const rows = [
      { row: "Open GitHub owner, Connected", id: "personal.owner", name: "owner", method: personal.id },
      { row: "Open GitHub app.equal, Connected", id: "app.equal", name: "app.equal", method: installation.id },
      { row: "Open GitHub app.unnamed, Connected", id: "app.unnamed", name: ABSENT, method: installation.id },
      { row: "Open GitHub studio, Personal account, Connected", id: "personal.studio", name: "studio", method: personal.id },
      { row: "Open GitHub studio, Jive GitHub App, Connected", id: "app.studio", name: "studio", method: installation.id },
      { row: "Open GitHub team, Jive GitHub App, app.1, Connected", id: "app.1", name: "team", method: installation.id },
      { row: "Open GitHub team, Jive GitHub App, app.2, Connected", id: "app.2", name: "team", method: installation.id },
    ];
    const connections = rows.map(({ id, name, method }, index) => account(`github:${index}`, name, { canonicalId: id, method }));
    listed([{ ...github, connections: [...connections, account("github:bare", ABSENT, { method: personal.id })] }]);
    const app = await openConnectors();
    const listedRows = [...rows, { row: "Open GitHub github:bare, Connected", id: "github:bare" }];
    expect(app.pressable().filter((name) => name.startsWith("Open GitHub "))).toEqual(listedRows.map(({ row }) => row));
    expect(app.texts()).toContain("owner");
    expect(app.texts()).not.toContain("personal.owner");
    expect(app.texts()).toContain("· app.1");
    expect(app.texts()).toContain("· app.2");
    expect(app.texts()).not.toContain("· app.studio");
    for (const { row, id } of listedRows) {
      await app.press(row);
      expect(listedRows.filter((other) => app.texts().includes(other.id)).map((other) => other.id)).toEqual([id]);
      await app.press("Back to GitHub");
      await app.press("Back to Connectors");
    }
    await app.close();
  });

  test.each([
    { name: "new", existing: false },
    { name: "without a recorded method", existing: true },
  ])("chooses a method for an account $name", async ({ existing }) => {
    listed([{ ...github, connections: existing ? [account("github:1", "owner")] : [] }]);
    servers.reply("connectors:startSignIn", async () => WAITING);
    const app = await openConnectors();
    await app.press(existing ? "Open GitHub" : "Open GitHub, Not connected");
    if (existing) expect(app.texts()).toContain("Not specified");
    await app.press(existing ? "owner, Connected" : "Connect");
    if (existing) await app.press("Edit");
    expect(app.texts()).toContain(personal.description);
    expect(app.texts()).toContain(installation.description);
    await app.press(installation.label);
    await app.press(personal.label);
    await app.press(installation.label);
    await app.press("Continue");
    if (!existing) await app.tick("Repositories");
    await app.press("Continue");
    const submit = existing ? "Save & reconnect" : "Continue";
    await app.press(submit);
    expect(servers.callsOf("connectors:startSignIn")).toEqual([]);
    await app.type("Organization", "studio");
    await app.press(submit);
    const warnings = servers.asked.filter(({ name }) => name === "connectors:request").map(({ args }) => args);
    expect(warnings).toContainEqual({ mount: "github", method: installation.id, requested });
    expect(servers.callsOf("connectors:startSignIn")).toEqual([{ mount: "github", method: installation.id, requested, inputs: { organization: "studio" } }]);
    await app.close();
  });
});

describe("guided sign-in", () => {
  test("reads instructions and input metadata from the chosen option, then returns to the same account", async () => {
    const option = {
      id: "key",
      label: "API key",
      description: "",
      instructions: "1. Create a key.\n\n2. Paste it here.",
      inputs: [
        { name: "token", label: "Access key", description: "Keep it private.", secret: true, input: { _tag: "FreeText" } },
        { name: "notes", optional: true, multiline: true, input: { _tag: "FreeText" } },
        { name: "region", optional: true, description: "Choose a location.", input: { _tag: "Choice", options: ["Toronto"] } },
      ],
      steps: [{ kind: "done" }],
    };
    listed([{ ...JIRA, connectOptions: [option], connections: [account("jira:1", "first", { enabled: [] })] }]);
    servers.reply("connectors:startSignIn", signedInTo("jira:1"));
    const app = await openConnectors();
    await app.press("Open Jira first, Connected");
    expect(app.texts()).not.toContain("Setup steps");
    await app.press("Edit");
    const labels = app.texts();
    const start = labels.indexOf("Setup steps");
    expect(labels.slice(start, start + 7)).toEqual(["Setup steps", "1", "Create a key.", "2", "Paste it here.", "Access key", "Keep it private."]);
    expect(app.page()).toMatch(/"aria-label":"Access key"[^\n]*"secureTextEntry":true/);
    expect(app.page()).toMatch(/"aria-label":"Notes \(optional\)"[^\n]*"multiline":true/);
    expect(labels).toContain("Choose a location.");
    await app.press("Region (optional)");
    await app.press("Toronto");
    await app.press("Region (optional)");
    await app.press("None");
    await app.type("Access key", "fixture");
    await app.press("Save & reconnect");
    expect(servers.callsOf("connectors:startSignIn")).toEqual([{ mount: "jira", method: "key", inputs: { token: "fixture" }, requested: [] }]);
    expect(app.pressable()).toContain("Edit");
    expect(app.page()).not.toContain("fixture");
    await app.close();
  });

  test.each(["device-code", "oauth-pkce"] as const)("shows the instructions at approval for %s", async (kind) => {
    const instructions = "Enable sensitive scopes.\nApprove access.";
    listed([{ ...JIRA, connect: { instructions, inputs: [], steps: [{ kind }, { kind: "done" }] } }]);
    servers.reply("connectors:startSignIn", async () => ({
      ...WAITING,
      step: { ...WAITING.step, kind, authorizationUrl: "https://example.com/authorize" },
    }));
    const app = await openConnectors();
    await app.press("Open Jira, Not connected");
    await app.press("Connect");
    await app.press("Connect Jira");
    if (kind === "device-code") {
      expect(app.texts()).toContain("ABCD-1234");
      await app.press("Copy code");
    }
    const texts = app.texts();
    expect(texts).toContain("Enable sensitive scopes.");
    expect(texts).toContain("Approve access.");
    expect(texts).toContain("Waiting for you to approve…");
    expect(app.pressable()).toContain("Open Jira");
    expect(app.pressable()).toContain("Cancel");
    await app.close();
  });

  test("splits scope clauses without losing the warning or dropped permissions", async () => {
    listed([{ ...GITHUB, connections: [account("github:one", "first")] }]);
    servers.answer("connectors:request", { warning: "Read sites; deploy builds. Replace the token." });
    const app = await openConnectors();
    await app.press("Open GitHub first, Connected");
    await app.press("Edit");
    await app.tick("Sites");
    await app.tick("Repositories");
    const texts = app.texts();
    expect(texts.filter((text) => text === "•")).toHaveLength(4);
    const start = texts.indexOf("New token replaces the current one");
    const dropped = "Repositories stop working, because they aren’t checked.";
    expect(texts.slice(start + 1, start + 9)).toEqual(["•", "Read sites;", "•", "deploy builds.", "•", "Replace the token.", "•", dropped]);
    await app.close();
  });
});

describe("a connector without resources to choose", () => {
  test("signs in for an account at once, and shows it", async () => {
    listed([JIRA]);
    servers.reply("connectors:startSignIn", async () => ({ status: "refused", reason: "denied" }));
    const app = await openConnectors();
    await walk(app, [
      ["no account", () => app.press("Open Jira, Not connected")],
      ["new connection", () => app.press("Connect")],
      ["refused", () => app.press("Connect Jira")],
      ["given up", () => app.press("Cancel")],
      [
        "signed in",
        async () => {
          await app.press("Connect");
          servers.reply("connectors:startSignIn", async () => {
            listed([{ ...JIRA, connections: [account("jira:one", "first", { enabled: [] })] }]);
            return await signedInTo("jira:one")();
          });
          await app.press("Connect Jira");
        },
      ],
      [
        "its sign-in expired",
        async () => {
          listed([{ ...JIRA, connections: [account("jira:one", "first", { enabled: [], status: { _tag: "SignInExpired" } })] }]);
          await app.settle();
        },
      ],
    ]);
    expect(servers.callsOf("connectors:startSignIn")).toEqual([
      { mount: "jira", inputs: {}, requested: [] },
      { mount: "jira", inputs: {}, requested: [] },
    ]);
  });

  test.each([
    { name: "in Firefox on Android", OS: "android", maybeFirefox: Option.some("143.0.1"), opens: "org.mozilla.firefox: https://example.com/device" },
    { name: "in the phone's own browser without Firefox", OS: "android", maybeFirefox: Option.none(), opens: "https://example.com/device" },
    { name: "in the phone's own browser with an old Firefox", OS: "android", maybeFirefox: Option.some("142.0"), opens: "https://example.com/device" },
    {
      name: "in the phone's own browser where Firefox can't be checked",
      OS: "android",
      maybeFirefox: Option.some("143.0.1"),
      checkFails: true,
      opens: "https://example.com/device",
    },
    { name: "in Safari's view on iOS", OS: "ios", maybeFirefox: Option.none(), opens: "in the app: https://example.com/device" },
  ])("opens the sign-in's page $name", async (row) => {
    const { OS, maybeFirefox, opens } = row;
    listed([JIRA]);
    servers.reply("connectors:startSignIn", async () => WAITING);
    Object.assign(firefox, { maybeVersion: maybeFirefox, checkFails: "checkFails" in row });
    const app = await openConnectors();
    platform.OS = OS;
    await app.press("Open Jira, Not connected");
    await app.press("Connect");
    await app.press("Connect Jira");
    await app.press("Copy code");
    await app.press("Open Jira");
    expect(opened).toEqual(["copied ABCD-1234", opens]);
    const openProblem =
      "Couldn’t open Jira. Your device couldn’t open the approval link in a browser. Try again, or copy the code and open the approval page manually.";
    expect(app.texts()).not.toContain(openProblem);
    links.canOpen = false;
    await app.press("Open Jira");
    expect(app.texts()).toContain(openProblem);
    await app.close();
  });

  test("offers a member nothing", async () => {
    listed([JIRA], { canConnect: false });
    const app = await openConnectors();
    await walk(app, [["a member", () => app.press("Open Jira, Not connected")]]);
  });
});

describe("an account", () => {
  const CONNECTED = {
    ...GITHUB,
    connections: [account("github:one", "first"), account("github:two", "second")],
    repositories: [
      { id: "7", name: "studio/infra", connectionId: "github:one" },
      { id: "8", name: "studio/site", connectionId: "github:two" },
      { id: "9", name: "studio/new", connectionId: ABSENT },
    ],
  };

  test("is disconnected only once that is confirmed", async () => {
    listed([CONNECTED]);
    servers.reply("connectors:disconnect", async () => ({ status: "refused", reason: "in use" }));
    const app = await openConnectors();
    await walk(app, [
      ["the account", () => app.press("Open GitHub first, Connected")],
      ["asked first", () => app.press("Disconnect GitHub")],
      ["kept", () => app.press("Cancel")],
      [
        "refused",
        async () => {
          await app.press("Disconnect GitHub");
          await app.press("Confirm disconnect GitHub");
        },
      ],
      [
        "out of reach",
        async () => {
          servers.reply("connectors:disconnect", unreachable);
          await app.press("Disconnect GitHub");
          await app.press("Confirm disconnect GitHub");
        },
      ],
      [
        "disconnected",
        async () => {
          servers.reply("connectors:disconnect", async () => {
            listed([{ ...CONNECTED, connections: [account("github:two", "second")] }]);
            return { status: "disconnected" };
          });
          await app.press("Disconnect GitHub");
          await app.press("Confirm disconnect GitHub");
        },
      ],
    ]);
    expect(servers.callsOf("connectors:disconnect")).toEqual([{ connectionId: "github:one" }, { connectionId: "github:one" }, { connectionId: "github:one" }]);
  });

  test("takes over a repository, which its server may refuse", async () => {
    listed([CONNECTED]);
    servers.reply("repositoryAccounts:reassign", async () => false);
    const app = await openConnectors();
    await walk(app, [
      ["the account", () => app.press("Open GitHub second, Connected")],
      ["the other repositories", () => app.press("Use this account for")],
      ["one chosen", () => app.press("studio/infra")],
      ["not changed", () => app.press("Use this account")],
      [
        "out of reach",
        async () => {
          servers.reply("repositoryAccounts:reassign", unreachable);
          await app.press("Use this account");
        },
      ],
      [
        "changed",
        async () => {
          servers.reply("repositoryAccounts:reassign", async () => true);
          await app.press("Use this account");
        },
      ],
    ]);
    const asked = { mount: "github", repositoryId: "7", connectionId: "github:two" };
    expect(servers.callsOf("repositoryAccounts:reassign")).toEqual([asked, asked, asked]);
  });

  test("is joined by another, beside it", async () => {
    listed([CONNECTED]);
    const app = await openConnectors();
    await walk(app, [
      ["the detail view", () => app.press("Open GitHub")],
      ["another one asked for", () => app.press("+ Add connection")],
      ["cancelled back to detail", () => app.press("Cancel")],
      ["back to the list", () => app.press("Back to Connectors")],
    ]);
  });

  test("of a connector whose sign-in isn't here can't be joined by another", async () => {
    listed([{ ...CONNECTED, connectHosts: ["extension"] }]);
    const app = await openConnectors();
    await app.press("Open GitHub");
    expect(app.pressable()).not.toContain("+ Add connection");
    await app.close();
  });

  test("keeps account permissions read-only until Edit and discards changes on either route back", async () => {
    listed([
      {
        ...GITHUB,
        connections: [
          account("github:one", "primary-org", { enabled: [REPOSITORIES, SITES], status: { _tag: "Connected" } }),
          account("github:two", "release-bot", { enabled: [REPOSITORIES], status: { _tag: "SignInExpired" } }),
        ],
      },
      JIRA,
    ]);
    const app = await openConnectors();

    // Empty detail view: No accounts connected + primary Connect + zero checkboxes
    await app.press("Open Jira, Not connected");
    expect(app.texts()).toContain("‹ Connectors");
    expect(app.texts()).toContain("Jira");
    expect(app.texts()).toContain("No accounts connected.");
    expect(app.pressable()).toContain("Connect");
    expect(app.pressable()).not.toContain("+ Add connection");
    expect(app.page()).not.toContain("checkbox {");
    await app.press("Back to Connectors");

    // Connected detail view: multi-account list, multi-provider grouped permissions, status pill, secondary + Add connection, zero checkboxes
    await app.press("Open GitHub");
    expect(app.texts()).toContain("‹ Connectors");
    expect(app.texts()).toContain("GitHub");
    expect(app.texts()).toContain("Device code");
    expect(app.texts()).toContain("primary-org");
    expect(app.texts()).toContain("release-bot");
    expect(app.texts()).toContain("⚠ Sign-in expired");
    expect(app.texts()).toContain("git-host");
    expect(app.texts()).toContain("static-site-host");
    expect(app.texts()).toContain("Repositories: read, write");
    expect(app.texts()).toContain("Sites: deploy");
    expect(app.pressable()).toContain("+ Add connection");
    expect(app.pressable()).not.toContain("Connect");
    expect(app.page()).not.toContain("checkbox {");
    expect(app.texts().join(" ")).not.toMatch(/\boffers?\b/i);

    // Account details show only the permissions that are enabled.
    await app.press("release-bot, Sign-in expired");
    expect(app.texts()).not.toContain("‹ Connectors");
    expect(app.texts()).toContain("‹ GitHub");
    expect(app.texts()).toContain("release-bot");
    expect(app.texts()).toContain("Connection type:");
    expect(app.texts()).toContain("Permissions");
    expect(app.texts()).toContain("Repositories: read, write");
    expect(app.texts()).not.toContain("Sites: deploy");
    expect(app.page()).not.toContain("checkbox {");
    expect(app.pressable()).toContain("Disconnect GitHub");
    expect(app.texts()).not.toContain("Save & reconnect");
    expect(servers.asked.some(({ name }) => name === "connectors:request")).toBe(false);

    for (const back of ["Back to release-bot", "Cancel"]) {
      await app.press("Edit");
      expect(app.texts()).not.toContain("‹ Connectors");
      expect(app.texts()).toContain("‹ GitHub");
      expect(app.texts()).toContain("release-bot");
      expect(app.texts()).toContain("Edit");
      expect(app.texts()).toContain("⚠ Sign-in expired");
      expect(app.texts()).toContain("Save & reconnect");
      expect(app.pressable()).not.toContain("Disconnect GitHub");
      expect(app.page()).toMatch(/checkbox \{[^}]*"aria-label":"Sites"[^}]*"checked":false/);
      await app.tick("Sites");
      await app.press(back);
      expect(app.pressable()).toContain("Edit");
      expect(app.page()).not.toContain("checkbox {");
      expect(app.texts()).not.toContain("Sites: deploy");
    }
    await app.press("Edit");

    // Tapping connector name in breadcrumb returns to detail view
    await app.press("Back to GitHub");
    expect(app.pressable()).toContain("+ Add connection");

    // Tapping + Add connection opens New screen with breadcrumb and unchecked checkboxes
    await app.press("+ Add connection");
    expect(app.texts()).not.toContain("‹ Connectors");
    expect(app.texts()).toContain("‹ GitHub");
    expect(app.texts()).toContain("New");
    expect(app.texts()).toContain("Choose permissions");
    expect(app.pressable()).toContain("Cancel");
    expect(app.page()).toMatch(/checkbox \{[^}]*"aria-label":"Repositories"[^}]*"checked":false/);
    expect(app.page()).toMatch(/checkbox \{[^}]*"aria-label":"Sites"[^}]*"checked":false/);
    await app.press("Cancel");
    expect(app.pressable()).toContain("+ Add connection");
    await app.close();
  });
});

describe("a connector's passkey", () => {
  const SITE = "https://registry.example.org/settings/bot/tfa";
  const STEP = {
    _tag: "OrganizationPasskey",
    step: "passkey",
    rpId: "registry.example.org",
    instructions: "Click Add Security Key and choose Jive (studio)",
    url: SITE,
    signerConfigured: true,
  };
  const REGISTRY = { ...JIRA, mount: "registry", system: "registry", name: "Registry" };
  const withSetup = (more: object, groupsToo: object = {}) =>
    listed([{ ...REGISTRY, connections: [account("registry:one", "bot", { enabled: [], ...more })] }], groupsToo);
  const OPEN = "Open Registry bot, Setup incomplete";
  const ENABLED = "I've enabled it";
  const ADDED = "I've added the key";
  const OPEN_SITE = "Open Registry 2FA settings";
  const IN_FIREFOX = "org.mozilla.firefox: " + SITE;
  const DEVICE = { sessionId: "s1", thisDevice: false, thisSession: false, passkeyProviderEnabled: true };

  /** The phone's own passkey provider, as the native module answers for it. */
  const provider = { isEnabled: async (): Promise<boolean> => false, supported: true, opensSettings: async (): Promise<boolean> => true };
  const base = {
    async syncOrgMasterKey() {},
    async syncOrganizations() {},
    async syncPasskeys() {},
    async clearAll() {},
    getProviderState: async () => ({ enabled: false, supportsIncrementalUpdates: true, supported: provider.supported }),
  };
  const install = (module: object) => Reflect.set(globalThis, "expo", { modules: { JivePasskeyProvider: module } });
  const current = { ...base, isProviderEnabled: () => provider.isEnabled(), openProviderSettings: () => provider.opensSettings() };
  const expoBefore: unknown = Reflect.get(globalThis, "expo");
  beforeEach(() => {
    Object.assign(provider, { isEnabled: async () => false, supported: true, opensSettings: async () => true });
    withSetup({ setup: [STEP] });
    servers.reply("sessions:reportPasskeyProvider", async () => ABSENT);
    servers.answer("keys:listPasskeys", []);
  });
  afterEach(() => {
    Reflect.set(globalThis, "expo", expoBefore);
  });
  const reported = () => servers.callsOf("sessions:reportPasskeyProvider");
  /** What can be pressed among the setup's own buttons. */
  const offered = (app: DrawnApp) =>
    [ENABLED, ADDED, OPEN_SITE, "Open Passkey Settings", "Open Settings", "Check again"].filter((name) => app.pressable().includes(name));

  test("opens the passkey instructions only inside Finish setup", async () => {
    const app = await openConnectors();
    await app.press("Open Registry");
    expect(app.texts()).toContain("⚠ Setup incomplete");
    expect(app.texts()).not.toContain("Enable Jive as passkey provider");
    await app.press("bot, Setup incomplete");
    expect(app.pressable()).toContain("Finish setup");
    expect(app.pressable()).not.toContain("Edit");
    expect(offered(app)).toEqual([]);
    await app.press("Finish setup");
    expect(app.texts()).toContain("Enable Jive as passkey provider");
    expect(offered(app)).not.toEqual([]);
    await app.close();
  });

  test("is registered once the phone's provider is on, and the registry has checked it", async () => {
    install(current);
    servers.reply("connectors:completeSetupStep", async () => ({ status: "refused", reason: "No passkey found for registry.example.org yet." }));
    const app = await openConnectors();
    await walk(app, [
      [
        "the provider is off",
        async () => {
          await app.press(OPEN);
          await app.press("Finish setup");
        },
      ],
      ["its settings opened", () => app.press("Open Passkey Settings")],
      ["still off", () => app.press("Check again")],
      [
        "on",
        async () => {
          provider.isEnabled = async () => true;
          await returnToApp();
          await app.settle();
        },
      ],
      ["the registry's page opened", () => app.press(OPEN_SITE)],
      ["not added yet", () => app.press(ADDED)],
      [
        "refused without a reason",
        async () => {
          servers.reply("connectors:completeSetupStep", async () => ({ status: "refused", reason: "  " }));
          await app.press(ADDED);
        },
      ],
      [
        "out of reach",
        async () => {
          servers.reply("connectors:completeSetupStep", unreachable);
          await app.press(ADDED);
        },
      ],
      [
        "the registry's page can't be opened",
        async () => {
          await app.press("Edit Passkey added");
          links.canOpen = false;
          await app.press(OPEN_SITE);
        },
      ],
      [
        "registered",
        async () => {
          links.canOpen = true;
          await app.press(OPEN_SITE);
          servers.reply("connectors:completeSetupStep", async () => {
            withSetup({ setup: [{ ...STEP, completedAt: NOW }] });
            return { status: "completed" };
          });
          await app.press(ADDED);
        },
      ],
    ]);
    expect(opened).toEqual([IN_FIREFOX, IN_FIREFOX]);
    expect(new Set(servers.callsOf("connectors:completeSetupStep").map((args) => JSON.stringify(args)))).toEqual(
      new Set([JSON.stringify({ connectionId: "registry:one", step: "passkey" })]),
    );
    expect(reported()).toEqual([
      { sessionToken: TOKEN, enabled: false },
      { sessionToken: TOKEN, enabled: true },
    ]);
  });

  test("opens on Android only in Firefox, once it is installed and new enough", async () => {
    provider.isEnabled = async () => true;
    install(current);
    firefox.maybeVersion = Option.none();
    const app = await openConnectors();
    await walk(app, [
      [
        "no Firefox",
        async () => {
          await app.press(OPEN);
          await app.press("Finish setup");
        },
      ],
      ["its store page opened", () => app.press("Open Play Store")],
      [
        "an old one installed",
        async () => {
          firefox.maybeVersion = Option.some("142.0");
          await returnToApp();
          await app.settle();
        },
      ],
      [
        "turned off",
        async () => {
          Object.assign(firefox, { maybeVersion: Option.some("143.0.1"), opensTabs: false });
          await returnToApp();
          await app.settle();
        },
      ],
      [
        "the phone can't say",
        async () => {
          firefox.checkFails = true;
          await returnToApp();
          await app.settle();
        },
      ],
      [
        "ready",
        async () => {
          Object.assign(firefox, { opensTabs: true, checkFails: false });
          await returnToApp();
          await app.settle();
        },
      ],
      ["the registry's page opened in it", () => app.press(OPEN_SITE)],
      [
        "uninstalled meanwhile",
        async () => {
          await app.press("Edit Passkey added");
          firefox.maybeVersion = Option.none();
          await app.press(OPEN_SITE);
        },
      ],
    ]);
    expect(opened).toEqual(["https://play.google.com/store/apps/details?id=org.mozilla.firefox", IN_FIREFOX]);
  });

  test("goes by the newest check of Firefox, not by the last to answer", async () => {
    provider.isEnabled = async () => true;
    install(current);
    const app = await openConnectors();
    let answerFirst = (): void => {};
    firefox.maybeVersion = Option.none();
    firefox.maybeHeld = Option.some(
      new Promise<void>((resolve) => {
        answerFirst = resolve;
      }),
    );
    await app.press(OPEN);
    await app.press("Finish setup");
    firefox.maybeHeld = Option.none();
    firefox.maybeVersion = Option.some("143.0.1");
    await returnToApp();
    await app.settle();
    expect(offered(app)).toEqual([OPEN_SITE]);
    answerFirst();
    await app.settle();
    expect(offered(app)).toEqual([OPEN_SITE]);
    await app.close();
  });

  test("goes by the newest check of the phone's provider, not by the last to answer", async () => {
    const answers: Array<(enabled: boolean) => void> = [];
    install(current);
    const app = await openConnectors();
    provider.isEnabled = () =>
      new Promise((resolve) => {
        answers.push(resolve);
      });
    await app.press(OPEN);
    await app.press("Finish setup");
    await returnToApp();
    // The page's own check and the app's report ask, each twice.
    const [first = nothing, ...later] = answers;
    for (const answer of later) answer(true);
    await app.settle();
    expect(offered(app)).toEqual([OPEN_SITE]);
    first(false);
    await app.settle();
    expect(offered(app)).toEqual([OPEN_SITE]);
    await app.close();
  });

  test.each([
    { name: "iOS", OS: "ios" },
    { name: "macOS", OS: "macos" },
    { name: "another system", OS: "windows" },
  ])("waits for the provider to be turned on, and then opens the registry's page: $name", async ({ name, OS }) => {
    install(current);
    const app = await openConnectors();
    platform.OS = OS;
    await walk(app, [
      [
        name,
        async () => {
          await app.press(OPEN);
          await app.press("Finish setup");
        },
      ],
      [
        name + ", turned on",
        async () => {
          provider.isEnabled = async () => true;
          await app.press("Check again");
        },
      ],
      [name + ", the page opened", () => app.press(OPEN_SITE)],
    ]);
    expect(opened).toEqual(["in the app: " + SITE]);
    expect(reported()).toEqual([
      { sessionToken: TOKEN, enabled: false },
      { sessionToken: TOKEN, enabled: true },
    ]);
  });

  test("can't be registered from a phone too old for it before the person says another device is ready", async () => {
    provider.supported = false;
    install(current);
    const app = await openConnectors();
    await walk(app, [
      [
        "too old",
        async () => {
          await app.press(OPEN);
          await app.press("Finish setup");
        },
      ],
      ["another device is ready", () => app.press(ENABLED)],
    ]);
    expect(reported()).toEqual([]);
  });

  test("goes by the person's word on a build that can't tell", async () => {
    install(base);
    const app = await openConnectors();
    await walk(app, [
      [
        "the build can't tell",
        async () => {
          await app.press(OPEN);
          await app.press("Finish setup");
        },
      ],
      ["the app's settings opened", () => app.press("Open Settings")],
      [
        "they can't be opened",
        async () => {
          links.canOpen = false;
          await app.press("Open Settings");
        },
      ],
      ["the person says so", () => app.press(ENABLED)],
    ]);
    expect(opened).toEqual(["the app's settings"]);
    expect(reported()).toEqual([]);
  });

  test("opens the app's own settings when the provider's don't open", async () => {
    provider.opensSettings = async () => false;
    install(current);
    const app = await openConnectors();
    await app.press(OPEN);
    await app.press("Finish setup");
    await app.press("Open Passkey Settings");
    expect(opened).toEqual(["the app's settings"]);
    await app.close();
  });

  describe.each([
    {
      name: "iOS",
      OS: "ios",
      turnOn: "Turn on Jive under Settings › General › AutoFill & Passwords (on iOS 17, Settings › Passwords › Password Options), then return here.",
    },
    { name: "macOS", OS: "macos", turnOn: "Turn on Jive under System Settings › General › AutoFill & Passwords, then return here." },
  ])("on $name", ({ OS, turnOn }) => {
    const OFF = ["Open Passkey Settings", "Check again"];
    const SETTINGS_PROBLEM = "Couldn’t open passkey settings. Your device couldn’t open that settings screen directly. " + turnOn;
    const openSetup = async (module: object): Promise<DrawnApp> => {
      install(module);
      const app = await openConnectors();
      platform.OS = OS;
      await app.press(OPEN);
      await app.press("Finish setup");
      return app;
    };
    const comeBack = async (app: DrawnApp) => {
      await returnToApp();
      await app.settle();
    };

    test("asks for no settings when the provider is already on", async () => {
      provider.isEnabled = async () => true;
      const app = await openSetup(current);
      expect(offered(app)).toEqual([OPEN_SITE]);
      await app.close();
    });

    test("goes by what the system says on return, not by its settings having opened", async () => {
      let settingsOpened = 0;
      provider.opensSettings = async () => {
        settingsOpened++;
        return true;
      };
      const app = await openSetup(current);
      await app.press("Open Passkey Settings");
      expect(settingsOpened).toBe(1);
      expect(offered(app)).toEqual(OFF);
      // Cancelled: the person comes back with the provider still off.
      await comeBack(app);
      expect(offered(app)).toEqual(OFF);
      expect(app.texts()).toContain(turnOn);
      expect(reported()).toEqual([{ sessionToken: TOKEN, enabled: false }]);
      await app.press("Open Passkey Settings");
      provider.isEnabled = async () => true;
      await comeBack(app);
      expect(offered(app)).toEqual([OPEN_SITE]);
      expect(opened).toEqual([]);
      await app.close();
    });

    test("says where the setting is when it can't be opened, and keeps the step", async () => {
      provider.opensSettings = async () => false;
      const app = await openSetup(current);
      await app.press("Open Passkey Settings");
      expect(opened).toEqual([]);
      expect(app.texts()).toContain(SETTINGS_PROBLEM);
      expect(offered(app)).toEqual(OFF);
      provider.isEnabled = async () => true;
      await comeBack(app);
      expect(app.texts()).not.toContain(SETTINGS_PROBLEM);
      expect(offered(app)).toEqual([OPEN_SITE]);
      await app.close();
    });

    test("says where the setting is on a build that can't open it", async () => {
      const app = await openSetup(base);
      await app.press("Open Settings");
      expect(opened).toEqual([]);
      expect(app.texts()).toContain(SETTINGS_PROBLEM);
      expect(offered(app)).toEqual([ENABLED, "Open Settings"]);
      await app.close();
    });
  });

  test("is registered on the website once one of the account's devices is ready", async () => {
    const app = await openConnectors();
    platform.OS = "web";
    servers.forget("sessions:passkeyProviders");
    await walk(app, [
      [
        "not read yet",
        async () => {
          await app.press(OPEN);
          await app.press("Finish setup");
        },
      ],
      [
        "no device",
        async () => {
          servers.answer("sessions:passkeyProviders", []);
          await app.settle();
        },
      ],
      [
        "one without a name",
        async () => {
          servers.answer("sessions:passkeyProviders", [DEVICE]);
          await app.settle();
        },
      ],
      [
        "one with its system's name",
        async () => {
          servers.answer("sessions:passkeyProviders", [{ ...DEVICE, name: "  ", osName: " Android " }]);
          await app.settle();
        },
      ],
      [
        "one with a name",
        async () => {
          servers.answer("sessions:passkeyProviders", [{ ...DEVICE, name: "Pocket phone", osName: "Android" }]);
          await app.settle();
        },
      ],

      [
        "a server that can't tell",
        async () => {
          servers.fail("sessions:passkeyProviders", new Error("Could not find public function"));
          await app.settle();
        },
      ],
      ["the person says so", () => app.press(ENABLED)],
    ]);
    expect(servers.asked.filter(({ name }) => name === "sessions:passkeyProviders").map(({ args }) => args)).toContainEqual({ sessionToken: TOKEN });
  });

  test("isn't asked for once the website's session has ended, which signs the person out", async () => {
    servers.fail("sessions:passkeyProviders", new ConvexError("The session token opens no live session. Sign in again."));
    const app = await openConnectors();
    platform.OS = "web";
    await app.press(OPEN);
    await app.press("Finish setup");
    expect(offered(app)).toEqual([]);
    expect(app.pressable()).toContain("Create an account");
    await app.close();
  });

  test("has no way around the website's check while no device is ready, or none is known", async () => {
    const app = await openConnectors();
    platform.OS = "web";
    await app.press(OPEN);
    await app.press("Finish setup");
    expect(offered(app)).toEqual([]);
    servers.answer("sessions:passkeyProviders", []);
    await app.settle();
    expect(offered(app)).toEqual([]);
    await app.close();
  });

  test.each([
    { name: "a clean address", answer: () => Response.json({ android: { url: "https://expo.dev/artifacts/app.apk" } }), shown: true },
    { name: "an address without encryption", answer: () => Response.json({ android: { url: "http://expo.dev/app.apk" } }), shown: false },
    { name: "an address with a user in it", answer: () => Response.json({ android: { url: "https://user:pass@expo.dev/app.apk" } }), shown: false },
    { name: "no address", answer: () => Response.json({}), shown: false },
    { name: "an error", answer: () => Response.json({ android: { url: "https://expo.dev/artifacts/app.apk" } }, { status: 500 }), shown: false },
    { name: "no JSON", answer: () => new Response("<html>"), shown: false },
  ])("offers the app to a phone's browser from $name", async ({ answer, shown }) => {
    const agent = Option.getOrElse(Option.fromUndefinedOr(Object.getOwnPropertyDescriptor(navigator, "userAgent")), () => ({
      configurable: true,
      get: () => "Bun",
    }));
    Object.defineProperty(navigator, "userAgent", { configurable: true, get: () => "Mozilla/5.0 (Linux; Android 16)" });
    sites.set("https://jive.sh/install-links.json", answer);
    servers.answer("sessions:passkeyProviders", []);
    const app = await openConnectors();
    platform.OS = "web";
    await app.press(OPEN);
    await app.press("Finish setup");
    expect(app.page().includes("Install the Jive app")).toBe(shown);
    expect(app.page().includes(`"href":"https://expo.dev/artifacts/app.apk"`)).toBe(shown);
    await app.close();
    Object.defineProperty(navigator, "userAgent", agent);
  });

  test("is only shown to a member, who is asked nothing", async () => {
    withSetup({ setup: [STEP] }, { canConnect: false });
    const app = await openConnectors();
    platform.OS = "web";
    await walk(app, [["a member", () => app.press(OPEN)]]);
    expect(servers.asked.some(({ name }) => name === "sessions:passkeyProviders")).toBe(false);
  });

  test("is done already", async () => {
    withSetup({ setup: [{ ...STEP, completedAt: NOW }] });
    const app = await openConnectors();
    platform.OS = "web";
    await walk(app, [["done", () => app.press("Open Registry bot, Connected")]]);
    expect(servers.asked.some(({ name }) => name === "sessions:passkeyProviders")).toBe(false);
  });

  test.each([
    { name: "another site", more: { url: "https://evil.example.net/steal" } },
    { name: "no address", more: { url: ABSENT } },
    { name: "no signer yet, and nothing to read", more: { signerConfigured: false, instructions: "  " } },
  ])("never links to what isn't its own site: $name", async ({ name, more }) => {
    withSetup({ setup: [{ ...STEP, ...more }] });
    provider.isEnabled = async () => true;
    install(current);
    const app = await openConnectors();
    await walk(app, [
      [
        name,
        async () => {
          await app.press(OPEN);
          await app.press("Finish setup");
        },
      ],
    ]);
  });

  test("shows each step it knows", async () => {
    withSetup({
      setup: [
        { ...STEP, completedAt: NOW },
        { ...STEP, step: "second", rpId: "www.example.org", url: "https://www.example.org/keys" },
        { ...STEP, _tag: "SomethingNewer" },
      ],
    });
    provider.isEnabled = async () => true;
    install(current);
    servers.reply("connectors:completeSetupStep", async () => ({ status: "completed" }));
    const app = await openConnectors();
    await walk(app, [
      [
        "both",
        async () => {
          await app.press(OPEN);
          await app.press("Finish setup");
        },
      ],
      [
        "the second done",
        async () => {
          await app.press(OPEN_SITE);
          await app.press(ADDED);
        },
      ],
    ]);
    expect(servers.callsOf("connectors:completeSetupStep")).toEqual([{ connectionId: "registry:one", step: "second" }]);
  });

  test("is marked on a server older than the steps", async () => {
    withSetup({
      passkeySetup: { rpId: "registry.example.org", tfaSetupUrl: SITE, instructions: "Add it", signerConfigured: true, verified: false, verifiedAt: ABSENT },
    });
    provider.isEnabled = async () => true;
    install(current);
    servers.reply("connectors:markPasskeyVerified", refusing("Only an owner of this organization can do that."));
    const app = await openConnectors();
    await walk(app, [
      [
        "to do",
        async () => {
          await app.press(OPEN);
          await app.press("Finish setup");
          await app.press(OPEN_SITE);
        },
      ],
      ["refused", () => app.press(ADDED)],
      [
        "done",
        async () => {
          servers.reply("connectors:markPasskeyVerified", async () => {
            withSetup({
              passkeySetup: {
                rpId: "registry.example.org",
                tfaSetupUrl: SITE,
                instructions: "Add it",
                signerConfigured: true,
                verified: true,
                verifiedAt: NOW,
              },
            });
            return {
              status: "verified",
              connectionId: "registry:one",
              account: "bot",
              passkeyId: "p",
              verifiedAt: NOW,
            };
          });
          await app.press(ADDED);
        },
      ],
    ]);
    expect(servers.callsOf("connectors:markPasskeyVerified")).toEqual([{ connectionId: "registry:one" }, { connectionId: "registry:one" }]);
  });

  test("is asked for once, however often the person taps", async () => {
    provider.isEnabled = async () => true;
    install(current);
    const waiting: Array<() => void> = [];
    servers.reply(
      "connectors:completeSetupStep",
      () =>
        new Promise((resolve) => {
          waiting.push(() => {
            withSetup({ setup: [{ ...STEP, completedAt: NOW }] });
            resolve({ status: "completed" });
          });
        }),
    );
    const app = await openConnectors();
    await app.press(OPEN);
    await app.press("Finish setup");
    await app.press(OPEN_SITE);
    await app.press(ADDED);
    expect(offered(app)).toEqual([]);
    expect(servers.callsOf("connectors:completeSetupStep")).toHaveLength(1);
    for (const finish of waiting) finish();
    await app.settle();
    expect(app.pressable()).toContain("Edit");
    await app.close();
  });

  test("never reports manual confirmation as verified on this device, and keeps Firefox-blocked manual confirmation distinct", async () => {
    provider.supported = false;
    install(current);
    firefox.maybeVersion = Option.none();
    const app = await openConnectors();
    await app.press(OPEN);
    await app.press("Finish setup");
    await app.press(ENABLED);
    expect(app.texts()).toContain("Install Firefox");
    expect(app.texts()).toContain("Confirmed manually");
    expect(app.texts()).toContain("Confirmed on another device (not verified here)");
    expect(app.texts()).not.toContain("✓ Enabled");
    expect(app.texts()).not.toContain("Verified on this device");

    firefox.maybeVersion = Option.some("143.0.1");
    await returnToApp();
    await app.settle();
    expect(app.texts()).toContain("Step 5 of 6");
    expect(app.texts()).toContain("Confirmed on another device (not verified here)");
    expect(app.texts()).not.toContain("Verified on this device");
    await app.close();
  });

  test.each([
    {
      name: "missing",
      breakFirefox: () => {
        firefox.maybeVersion = Option.none();
      },
      expectedProblem:
        "Couldn’t open Registry 2FA settings. Firefox isn’t installed on this device, and Jive needs Firefox to show your passkeys on Android. Install Firefox from Play Store, return here, and try again.",
    },
    {
      name: "turned off",
      breakFirefox: () => {
        firefox.opensTabs = false;
      },
      expectedProblem:
        "Couldn’t open Registry 2FA settings. Firefox is turned off on this device, so Android couldn’t open the 2FA page in it. Enable Firefox in Play Store or your device’s Apps settings, return here, and try again.",
    },
    {
      name: "too old",
      breakFirefox: () => {
        firefox.maybeVersion = Option.some("142.0");
      },
      expectedProblem:
        "Couldn’t open Registry 2FA settings. Firefox 142.0 is too old to show Jive’s passkeys (needs 143+). Update Firefox from Play Store, return here, and try again.",
    },
    {
      name: "unchecked",
      breakFirefox: () => {
        firefox.checkFails = true;
      },
      expectedProblem:
        "Couldn’t open Registry 2FA settings. Couldn’t check whether Firefox is installed and ready on this device. Open Play Store to install or update Firefox, return here, and try again.",
    },
  ])("leaves registration incomplete when Firefox is $name at launch, then records opening once on retry", async ({ breakFirefox, expectedProblem }) => {
    provider.isEnabled = async () => true;
    install(current);
    const app = await openConnectors();
    await app.press(OPEN);
    await app.press("Finish setup");
    expect(app.texts()).toContain("Step 5 of 6");
    expect(offered(app)).toEqual([OPEN_SITE]);

    breakFirefox();
    await app.press(OPEN_SITE);

    expect(opened).toEqual([]);
    expect(app.texts()).toContain("Step 4 of 6");
    expect(app.texts()).toContain(expectedProblem);
    expect(app.texts()).not.toContain("Security key settings opened");
    expect(app.texts()).not.toContain("Passkey added");
    expect(app.pressable()).toContain("Open Play Store");
    expect(app.pressable()).not.toContain(ADDED);

    Object.assign(firefox, { maybeVersion: Option.some("143.0.1"), opensTabs: true, checkFails: false });
    await returnToApp();
    await app.settle();

    expect(app.texts()).toContain("Step 5 of 6");
    expect(app.texts()).not.toContain(expectedProblem);
    expect(app.texts()).not.toContain("Security key settings opened");
    expect(offered(app)).toEqual([OPEN_SITE]);

    await app.pressTwice(OPEN_SITE);

    expect(opened).toEqual([IN_FIREFOX]);
    expect(app.texts()).toContain("Step 6 of 6");
    expect(app.texts()).toContain("Security key settings opened");
    expect(offered(app)).toEqual([ADDED]);
    await app.close();
  });

  test("gives iOS users Safari recovery instructions without mentioning Firefox, and records opening once on retry", async () => {
    provider.isEnabled = async () => true;
    install(current);
    const app = await openConnectors();
    platform.OS = "ios";
    await app.press(OPEN);
    await app.press("Finish setup");
    expect(app.texts()).toContain("Step 5 of 6");

    links.canOpen = false;
    await app.press(OPEN_SITE);

    expect(opened).toEqual([]);
    expect(app.texts()).toContain("Step 5 of 6");
    expect(app.texts()).not.toContain("Security key settings opened");
    expect(app.texts()).toContain(
      "Couldn’t open Registry 2FA settings. Safari couldn’t open the 2FA page on this device. Check that Safari isn’t restricted in Screen Time settings, then try again.",
    );
    expect(app.texts().join(" ").toLowerCase()).not.toContain("firefox");
    expect(offered(app)).toEqual([OPEN_SITE]);

    links.canOpen = true;
    await app.press(OPEN_SITE);

    expect(opened).toEqual(["in the app: " + SITE]);
    expect(app.texts()).toContain("Step 6 of 6");
    expect(app.texts()).toContain("Security key settings opened");
    expect(app.texts().join(" ").toLowerCase()).not.toContain("firefox");
    expect(offered(app)).toEqual([ADDED]);
    await app.close();
  });
});

describe("a connector's organization SSH key", () => {
  const SSH_URL = "https://github.com/settings/ssh/new";
  const SSH_PUBLIC_KEY = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIMadeUpKeyForTestsOnlyNobodyHoldsItsSecret00 jive.sh";
  const SSH_STEP = {
    _tag: "OrganizationSshKey",
    step: "sshKey",
    keyTitle: "Jive - studio",
    instructions:
      'Add studio\'s SSH public key to your GitHub account twice — once as an Authentication Key and once as a Signing Key — using the title "Jive - studio" for both.',
    url: SSH_URL,
    sshPublicKey: SSH_PUBLIC_KEY,
  };
  const withSshSetup = (more: object, groupsToo: object = {}) =>
    listed([{ ...GITHUB, connections: [account("github:one", "octocat", { ...more })] }], groupsToo);

  test("shows title, public key, copy actions, SSH settings link, refusal error, and verifies completion", async () => {
    withSshSetup({ status: { _tag: "SetupIncomplete", missing: ["sshKey"] }, setup: [SSH_STEP] });
    servers.reply("connectors:completeSetupStep", async () => ({
      status: "refused",
      reason: "GitHub account octocat has studio's SSH key as an Authentication Key, but is missing it as a Signing Key.",
    }));
    const app = await openConnectors();
    await app.press("Open GitHub octocat, Setup incomplete");
    expect(app.pressable()).toContain("Finish setup");
    expect(app.pressable()).not.toContain("Edit");
    await app.press("Finish setup");
    expect(app.texts()).toContain("Add SSH keys");
    expect(app.texts()).toContain("Jive - studio");
    expect(app.texts()).toContain(SSH_PUBLIC_KEY);
    expect(app.pressable()).toContain("Open GitHub SSH settings");
    expect(app.pressable()).toContain("Verify SSH keys");

    await app.press("Copy title");
    await app.press("Copy public key");
    expect(opened).toContain("copied Jive - studio");
    expect(opened).toContain(`copied ${SSH_PUBLIC_KEY}`);

    await app.press("Open GitHub SSH settings");
    expect(opened).toContain(SSH_URL);

    await app.press("Verify SSH keys");
    expect(app.texts().some((text) => text.includes("missing it as a Signing Key"))).toBe(true);

    servers.reply("connectors:completeSetupStep", async () => {
      withSshSetup({ status: { _tag: "Connected" }, setup: [{ ...SSH_STEP, completedAt: NOW }] });
      return { status: "completed" };
    });
    await app.press("Verify SSH keys");
    expect(app.pressable()).toContain("Edit");
    expect(servers.callsOf("connectors:completeSetupStep")).toEqual([
      { connectionId: "github:one", step: "sshKey" },
      { connectionId: "github:one", step: "sshKey" },
    ]);
    await app.close();
  });

  test("shows member-pending state for non-owners and disables verification when SSH key is uninitialized", async () => {
    withSshSetup({ status: { _tag: "SetupIncomplete", missing: ["sshKey"] }, setup: [SSH_STEP] }, { canConnect: false });
    const memberApp = await openConnectors();
    await memberApp.press("Open GitHub octocat, Setup incomplete");
    expect(memberApp.texts()).toContain("An owner of studio finishes setup.");
    expect(memberApp.pressable()).not.toContain("Finish setup");
    expect(memberApp.pressable()).not.toContain("Verify SSH keys");
    await memberApp.press("Back to GitHub");
    await memberApp.press("Back to Connectors");
    await memberApp.close();

    withSshSetup({ status: { _tag: "SetupIncomplete", missing: ["sshKey"] }, setup: [{ ...SSH_STEP, sshPublicKey: ABSENT }] });
    const ownerApp = await openConnectors();
    await ownerApp.press("Open GitHub octocat, Setup incomplete");
    await ownerApp.press("Finish setup");
    expect(ownerApp.texts().some((text) => text.includes("isn’t initialized"))).toBe(true);
    expect(ownerApp.pressable()).not.toContain("Verify SSH keys");
    await ownerApp.close();
  });

  test("shows only the warning until Finish setup opens", async () => {
    withSshSetup({ status: { _tag: "SetupIncomplete", missing: ["sshKey"] }, setup: [SSH_STEP] });
    const app = await openConnectors();
    await app.press("Open GitHub");
    expect(app.texts()).toContain("⚠ Setup incomplete");
    expect(app.texts()).not.toContain("Add SSH keys");
    expect(app.pressable()).not.toContain("Verify SSH keys");
    expect(app.pressable()).toContain("+ Add connection");
    expect(app.page()).not.toContain("checkbox {");
    await app.press("octocat, Setup incomplete");
    expect(app.pressable()).toContain("Finish setup");
    expect(app.pressable()).not.toContain("Verify SSH keys");
    await app.press("Finish setup");
    expect(app.texts()).toContain("Add SSH keys");
    expect(app.pressable()).toContain("Verify SSH keys");
    await app.close();
  });
});

describe("Needed for and Used by", () => {
  const NEEDED_REPOS = {
    ...REPOSITORIES,
    neededFor: ["Organization repo", "CI workflows"],
  };
  const OPTIONAL_SITES = {
    ...SITES,
    neededFor: [],
  };
  const MODERN_GITHUB = {
    mount: "github",
    system: "github",
    name: "GitHub",
    connectHosts: ["app"],
    connect: CONNECT,
    resourceTypes: ["repository", "site"],
    resourcePermissions: [NEEDED_REPOS, OPTIONAL_SITES],
    connections: [],
  };

  test("auto-prechecks Needed for permissions on New connection and leaves others unchecked", async () => {
    listed([MODERN_GITHUB]);
    const app = await openConnectors();
    await app.press("Open GitHub, Not connected");
    await app.press("Connect");

    expect(app.texts()).toContain("Needed by");
    expect(app.texts()).toContain("Organization repo");
    expect(app.texts()).toContain("CI workflows");
    expect(app.page()).toMatch(/checkbox \{[^}]*"aria-label":"Repositories"[^}]*"checked":true/);
    expect(app.page()).toMatch(/checkbox \{[^}]*"aria-label":"Sites"[^}]*"checked":false/);
    await app.close();
  });

  test("adding Sites preserves Deployments unless explicitly unchecked", async () => {
    const deployments = { provider: "backend-host", resourceType: "deployment", label: "Deployments", description: "Deploy workers", permissions: ["write"] };
    listed([
      { ...MODERN_GITHUB, resourcePermissions: [deployments, OPTIONAL_SITES], connections: [account("github:one", "primary", { enabled: [deployments] })] },
    ]);
    servers.reply("connectors:startSignIn", async () => WAITING);
    const app = await openConnectors();
    await app.press("Open GitHub primary, Connected");
    await app.press("Edit");
    expect(app.page()).toMatch(/checkbox \{[^}]*"aria-label":"Deployments"[^}]*"checked":true/);
    expect(app.texts()).toContain("Enabled");
    expect(app.page()).toMatch(/checkbox \{[^}]*"aria-label":"Sites"[^}]*"checked":false/);
    expect(app.texts()).not.toContain("New token replaces the current one");
    expect(holds.held()).toBe(false);
    await app.tick("Sites");
    expect(holds.held()).toBe(true);
    await app.tick("Sites");
    expect(holds.held()).toBe(false);
    await app.tick("Sites");
    expect(app.texts()).toContain("New token replaces the current one");
    await app.tick("Deployments");
    expect(app.page()).toContain("Deployments stop working, because they aren’t checked.");
    await app.tick("Deployments");
    await app.press("Save & reconnect");
    expect(servers.callsOf("connectors:startSignIn")).toEqual([
      {
        mount: "github",
        inputs: {},
        requested: [
          { provider: "backend-host", resourceType: "deployment" },
          { provider: "static-site-host", resourceType: "site" },
        ],
      },
    ]);
    await app.close();
  });

  test("opens repository URLs and the named workflow from account usage", async () => {
    const organization = "https://github.com/jive-sh/organization";
    const docs = "https://github.com/jive-sh/docs";
    listed([
      {
        ...MODERN_GITHUB,
        connections: [
          account("github:one", "primary", {
            usedBy: ["old label"],
            usedByItems: [
              { kind: "repository", label: "Organization repository", repository: "jive-sh/organization", url: organization },
              { kind: "repository", label: "jive-sh/docs", repository: "jive-sh/docs", url: docs },
              { kind: "repository", label: "Unknown", repository: "unknown" },
              { kind: "repository", label: "Invalid", repository: "invalid", url: "http://example.org" },
              { kind: "workflow", label: "Release workflow", workflow: "release" },
            ],
          }),
        ],
      },
    ]);
    const app = await openConnectors();
    await app.press("Open GitHub");
    const texts = app.texts();
    expect(texts).not.toContain("old label");
    const usedBy = texts.indexOf("Used by");
    expect(texts.slice(usedBy, usedBy + 6)).toEqual(["Used by", "Organization repository", "jive-sh/docs", "Unknown", "Invalid", "Release workflow"]);
    expect(app.page()).toMatch(/"role":"link","self":"flex-start","tabIndex":0,"textDecorationLine":"underline"[^\n]*\n\s*"Organization repository"/);
    expect(app.page()).toMatch(/"role":"link","self":"flex-start","tabIndex":0,"textDecorationLine":"underline"[^\n]*\n\s*"jive-sh\/docs"/);
    expect(app.page()).toMatch(/"role":"link","self":"flex-start","tabIndex":0,"textDecorationLine":"underline"[^\n]*\n\s*"Release workflow"/);
    for (const label of ["Invalid", "Unknown"]) {
      expect(app.texts()).toContain(label);
      expect(app.pressable()).not.toContain(label);
    }
    await app.press("Organization repository");
    await app.press("primary, Connected");
    links.canOpen = false;
    await app.press("jive-sh/docs");
    expect(app.page()).toContain("Couldn’t open this repository.");
    links.canOpen = true;
    await app.press("jive-sh/docs");
    expect(app.page()).not.toContain("Couldn’t open this repository.");
    expect(opened).toEqual([organization, docs]);
    await app.press("Release workflow");
    expect(Option.getOrThrow(Option.fromUndefinedOr(keystore.get("jive.session.place")))).toContain(
      "/organizations?name=studio&tab=workflows&workflow=release",
    );
    await app.close();
  });

  test("shows Used by on Detail and View and Needed for alongside Enabled on Edit", async () => {
    listed([
      {
        ...MODERN_GITHUB,
        connections: [
          account("github:one", "primary-org", {
            enabled: [REPOSITORIES],
            usedBy: ["studio/organization", "Deploy workflow"],
          }),
        ],
      },
    ]);
    const app = await openConnectors();
    await app.press("Open GitHub");
    expect(app.texts()).toContain("Used by");
    expect(app.texts()).toContain("Deploy workflow");
    expect(app.pressable()).not.toContain("Deploy workflow");
    await app.press("studio/organization");

    await app.press("primary-org, Connected");
    expect(app.texts()).not.toContain("Enabled");
    expect(app.texts()).toContain("Used by");
    expect(app.texts()).toContain("Deploy workflow");
    expect(app.pressable()).not.toContain("Deploy workflow");
    await app.press("studio/organization");
    expect(opened).toEqual(["https://github.com/studio/organization", "https://github.com/studio/organization"]);
    await app.press("Edit");
    expect(app.texts()).not.toContain("Used by");
    expect(app.texts()).toContain("Needed by");
    expect(app.texts()).toContain("Organization repo");
    expect(app.texts()).toContain("CI workflows");
    expect(app.texts()).toContain("Enabled");
    expect(app.page()).toMatch(/checkbox \{[^}]*"aria-label":"Repositories"[^}]*"checked":true/);
    expect(app.page()).toMatch(/checkbox \{[^}]*"aria-label":"Sites"[^}]*"checked":false/);
    await app.close();
  });

  test("deep-linking to ?connector=<system> opens that connector detail view directly", async () => {
    const CONVEX = {
      mount: "convex",
      system: "convex",
      name: "Convex",
      connectHosts: ["app"],
      connect: CONNECT,
      resourceTypes: [],
      resourcePermissions: [],
      connections: [account("convex:one", "jive-prod", { enabled: [], usedBy: ["jive-sh"] })],
    };
    listed([MODERN_GITHUB, CONVEX]);
    arrival.maybeUrl = Option.some("https://jive.sh/organizations?name=studio&connector=convex");
    const app = await openApp();
    expect(app.texts()).toContain("Convex");
    expect(app.texts()).toContain("jive-prod");
    expect(app.texts()).toContain("Used by");

    await app.press("Back to Connectors");
    expect(app.texts()).toContain("GitHub");
    expect(app.texts()).toContain("Convex");
    await app.close();
  });
});
