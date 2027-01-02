import { afterAll, beforeEach, describe, expect, setSystemTime, test } from "bun:test";
import { classifyConvexError, ConvexServerFault } from "../convex/errors";
import { ConvexError } from "../convex/functions";
import { ABSENT } from "../testDoubles/absent";
import { openApp, opened, resetApp, servers, TOKEN, type DrawnApp } from "../testDoubles/drawnApp";
import { nothing, refusing, unanswered, unreachable, walk } from "../testDoubles/walk";

/** The pages under Organizations, except its workflows, drawn whole in each of their states. */

const NOW = Date.UTC(2026, 10, 30, 12, 0);
const MINUTE = 60_000;

const STUDIO = {
  name: "studio",
  codeRepositories: [{ owner: "studio", name: "organization" }],
  deployingRepository: { owner: "studio", name: "organization" },
  convexServer: { hosting: "managed", url: "https://studio.convex.cloud" },
  awaitingFirstDeploy: false,
};
const BAND = {
  name: "band",
  codeRepositories: [{ owner: "band", name: "org" }],
  deployingRepository: { owner: "band", name: "org" },
  convexServer: { hosting: "selfHosted", url: "https://band.example.com" },
  awaitingFirstDeploy: false,
};
const BARE = { name: "bare", codeRepositories: [] };
const OWNER = {
  role: "owner",
  users: [
    { username: "amber-river-stone", role: "owner", you: true },
    { username: "cedar", role: "member", you: false },
    { username: "birch", role: "owner", you: false },
  ],
};

const CONNECT = { inputs: [], steps: [{ kind: "device-code" }, { kind: "done" }] };
const GITHUB_OPTION = {
  system: "github",
  name: "GitHub",
  packageName: "jive-connector-github",
  mount: "github",
  connect: CONNECT,
  resourcePermissions: [
    { provider: "git-host", resourceType: "repository", label: "Repositories", description: "Read and commit to repositories you can push to." },
  ],
};
const ORGANIZATION_TYPE = { provider: "git-host", resourceType: "organization" };
const REPOSITORY_TYPE = { provider: "git-host", resourceType: "repository" };
/** GitHub as a server lists it that takes a choice of permissions. */
const CHOOSABLE_OPTION = {
  ...GITHUB_OPTION,
  resourcePermissions: [
    {
      ...ORGANIZATION_TYPE,
      label: "Organizations",
      description: "",
      permissions: ["read"],
      permissionCapabilities: { read: ["See the organizations you belong to"] },
      neededFor: [],
    },
    {
      ...REPOSITORY_TYPE,
      label: "Repositories",
      description: "",
      permissions: ["write"],
      permissionCapabilities: { write: ["Push commits"] },
      neededFor: ["Organization repository"],
    },
  ],
};
const PENDING_CONNECTION = {
  id: "pending-1",
  system: "github",
  mount: "github",
  packageName: "jive-connector-github",
  account: { id: "42", name: "alex-dev" },
  expiresAt: NOW + 30 * MINUTE,
};
const WRITABLE_REPO = {
  owner: "Acme-Org",
  name: "Org_Starter",
  fullName: "Acme-Org/Org_Starter",
  immutableId: "1001",
  ownerImmutableId: "2002",
  ownerType: "organization",
  visibility: "private",
  defaultBranch: "main",
  url: "https://github.com/Acme-Org/Org_Starter",
  canPush: true,
};
const READONLY_REPO = {
  owner: "Acme-Org",
  name: "Read_Only",
  fullName: "Acme-Org/Read_Only",
  immutableId: "1002",
  ownerImmutableId: "2002",
  ownerType: "organization",
  visibility: "public",
  defaultBranch: "main",
  url: "https://github.com/Acme-Org/Read_Only",
  canPush: false,
};
const repositoryNamed = (name: string) => ({ ...WRITABLE_REPO, name, fullName: "Acme-Org/" + name, immutableId: name });
const REPOSITORIES_PAGE = "pendingGitHostConnections:listRepositoriesPage";
/** An error of Jive's server, as the app's client of it tells it. */
const failing = (message: string) => async () => {
  throw classifyConvexError("jive", new Error(message));
};
/** An older server, which has one list of repositories and no pages. In production it says no more than this. */
const hasNoPages = failing("[Request ID: 0a1b] Server Error");
const WAITING = {
  status: "waiting",
  requestId: "r1",
  step: { kind: "device-code", verificationUrl: "https://example.com/device", userCode: "ABCD-1234", expiresAt: NOW + 10 * MINUTE, pollAfterMs: 5 * MINUTE },
};

beforeEach(async () => {
  setSystemTime(NOW);
  await resetApp();
  servers.answer("organizations:list", [STUDIO, BAND, BARE]);
  servers.answer("organizationMemberships:list", OWNER);
  servers.answer("packageIndex:list", []);
  servers.answer("pendingGitHostConnections:options", [GITHUB_OPTION]);
  servers.answer("pendingGitHostConnections:list", []);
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
    servers.reply(REPOSITORIES_PAGE, hasNoPages);
  });

  test("shows setup instructions before starting a repository host sign-in with no fields", async () => {
    const instructions = "Use the account that owns the repository.";
    servers.answer("pendingGitHostConnections:options", [{ ...GITHUB_OPTION, connect: { ...CONNECT, instructions } }]);
    servers.reply("pendingGitHostConnections:startSignIn", async () => WAITING);
    const app = await openOrganizations();
    await app.press("Connect GitHub");
    expect(app.texts()).toContain("Setup steps");
    expect(app.texts()).toContain(instructions);
    expect(servers.callsOf("pendingGitHostConnections:startSignIn")).toEqual([]);
    await app.press("Connect GitHub");
    expect(app.texts()).toContain("Approve in GitHub");
    expect(app.texts()).toContain(instructions);
    expect(servers.callsOf("pendingGitHostConnections:startSignIn")).toHaveLength(1);
    await app.close();
  });

  test("lists the permissions first, with what the organization needs checked, and asks for exactly those once the warning shows", async () => {
    servers.answer("pendingGitHostConnections:options", [CHOOSABLE_OPTION]);
    servers.reply("pendingGitHostConnections:startSignIn", async () => WAITING);
    const app = await openOrganizations();
    await app.press("Connect GitHub");
    // Until the warning is read, nobody can sign in past it.
    expect(app.texts()).toContain("Connect GitHub");
    expect(app.pressable()).not.toContain("Connect GitHub");
    servers.answer("pendingGitHostConnections:request", { warning: "Can write every repository you can push to; can manage their webhooks." });
    await app.settle();
    const texts = app.texts();
    expect(texts.slice(texts.indexOf("1. Connect a repository host"), texts.indexOf("Back") + 1)).toEqual([
      "1. Connect a repository host",
      "Permissions",
      "Organizations",
      "read",
      "•",
      "See the organizations you belong to",
      "✓",
      "Repositories",
      "write",
      "•",
      "Push commits",
      "Needed by",
      "•",
      "Organization repository",
      "GitHub will grant",
      "•",
      "Can write every repository you can push to;",
      "•",
      "can manage their webhooks.",
      "Connect GitHub",
      "Back",
    ]);
    expect(app.page()).toMatch(/checkbox \{[^}]*"aria-label":"Organizations"[^}]*"checked":false/);
    expect(app.page()).toMatch(/checkbox \{[^}]*"aria-label":"Repositories"[^}]*"checked":true/);
    expect(servers.asked).toContainEqual({
      name: "pendingGitHostConnections:request",
      args: { sessionToken: TOKEN, system: "github", requested: [REPOSITORY_TYPE] },
    });
    expect(servers.callsOf("pendingGitHostConnections:startSignIn")).toEqual([]);

    await app.press("Connect GitHub");
    expect(app.texts()).toContain("Approve in GitHub");
    expect(servers.callsOf("pendingGitHostConnections:startSignIn")).toEqual([{ sessionToken: TOKEN, system: "github", requested: [REPOSITORY_TYPE] }]);
    await app.close();
  });

  test("can't sign in without what the organization needs, and says so", async () => {
    const required = "⚠ Creating an organization needs Repositories. Check them to continue.";
    servers.answer("pendingGitHostConnections:options", [CHOOSABLE_OPTION]);
    servers.answer("pendingGitHostConnections:request", { warning: "Can write every repository you can push to." });
    servers.reply("pendingGitHostConnections:startSignIn", async () => WAITING);
    const app = await openOrganizations();
    await app.press("Connect GitHub");
    expect(app.texts()).not.toContain(required);
    await app.tick("Repositories");
    expect(app.texts()).toContain(required);
    expect(app.texts()).not.toContain("GitHub will grant");
    expect(app.pressable()).not.toContain("Connect GitHub");
    await app.tick("Organizations");
    expect(app.texts()).toContain(required);
    expect(app.pressable()).not.toContain("Connect GitHub");
    await app.tick("Repositories");
    expect(app.texts()).not.toContain(required);
    await app.press("Connect GitHub");
    const requested = [ORGANIZATION_TYPE, REPOSITORY_TYPE];
    expect(servers.callsOf("pendingGitHostConnections:startSignIn")).toEqual([{ sessionToken: TOKEN, system: "github", requested }]);
    // The server has no warning for a choice without what is needed, so it is never asked for one.
    const warningsAsked = servers.asked.filter(({ name }) => name === "pendingGitHostConnections:request").map(({ args }) => args["requested"]);
    expect(warningsAsked).toContainEqual(requested);
    expect(warningsAsked).not.toContainEqual([]);
    expect(warningsAsked).not.toContainEqual([ORGANIZATION_TYPE]);
    await app.close();
  });

  test("says why the server refused the chosen permissions, and why their warning can't be read", async () => {
    servers.answer("pendingGitHostConnections:options", [CHOOSABLE_OPTION]);
    servers.answer("pendingGitHostConnections:request", { warning: "Can write every repository you can push to." });
    servers.reply("pendingGitHostConnections:startSignIn", async () => ({ status: "refused", reason: "Choose what the organization needs." }));
    const app = await openOrganizations();
    await app.press("Connect GitHub");
    await app.press("Connect GitHub");
    expect(app.texts()).toContain("Couldn’t connect GitHub. Choose what the organization needs. Try again.");
    expect(app.page()).toMatch(/checkbox \{[^}]*"aria-label":"Repositories"[^}]*"checked":true/);
    expect(app.pressable()).toContain("Connect GitHub");
    servers.fail("pendingGitHostConnections:request", new ConvexError("Choose what the organization needs."));
    await app.settle();
    expect(app.texts().filter((text) => text.startsWith("Couldn’t load requested permissions."))).toHaveLength(1);
    expect(app.pressable()).not.toContain("Connect GitHub");
    await app.close();
  });

  test.each([
    { missing: "the permissions' new fields", option: GITHUB_OPTION },
    { missing: "the warning's query", option: CHOOSABLE_OPTION },
  ])("signs in at once, with no choice and sending none, on a server without $missing", async ({ option }) => {
    servers.answer("pendingGitHostConnections:options", [option]);
    servers.fail("pendingGitHostConnections:request", new Error("Could not find public function for 'pendingGitHostConnections:request'"));
    servers.reply("pendingGitHostConnections:startSignIn", async () => WAITING);
    const app = await openOrganizations();
    await app.press("Connect GitHub");
    expect(app.texts()).toContain("Approve in GitHub");
    expect(app.texts()).not.toContain("Permissions");
    expect(servers.callsOf("pendingGitHostConnections:startSignIn")).toEqual([{ sessionToken: TOKEN, system: "github" }]);
    await app.close();
  });

  test("connects GitHub, selects a writable repository, auto-suggests name, and opens awaiting Settings", async () => {
    servers.reply("pendingGitHostConnections:startSignIn", async () => ({ ...WAITING, step: { ...WAITING.step, pollAfterMs: 15 } }));
    servers.reply("pendingGitHostConnections:pollSignIn", async () => ({ status: "completed", step: { kind: "done", connectionId: "pending-new-1" } }));
    servers.reply("pendingGitHostConnections:listRepositories", async () => ({
      status: "ok",
      account: { id: "42", name: "alex-dev" },
      repositories: [WRITABLE_REPO, READONLY_REPO],
    }));
    servers.reply("organizations:create", async () => ({
      name: "acme-org-org-starter",
      convexServer: { hosting: "selfHosted", url: "https://starter.example.com" },
      repository: { owner: "Acme-Org", name: "Org_Starter" },
      awaitingFirstDeploy: true,
      starterCommitSha: "abc123",
    }));

    const app = await openOrganizations();
    expect(app.texts()).toContain("1. Connect a repository host");
    await app.press("Connect GitHub");
    await Bun.sleep(40);
    await app.settle();

    // Step 2: only writable repos are listed
    expect(app.texts()).toContain("2. Select a repository");
    expect(app.texts()).toContain("Acme-Org/Org_Starter");
    expect(app.texts()).not.toContain("Acme-Org/Read_Only");
    await app.press("Acme-Org/Org_Starter, private");

    // Step 3: Name auto-suggested and Convex Hosting label shown (never bare "Hosting")
    expect(app.texts()).toContain("3. Organization details");
    expect(app.texts()).toContain("Convex Hosting");
    expect(app.texts()).not.toContain("Hosting");
    expect(app.page()).toContain(`"value":"acme-org-org-starter"`);
    await app.press("Self-hosted");
    await app.type("Server address", " https://starter.example.com ");
    await app.type("Admin key", " fixture-key ");
    await app.press("Create");

    expect(servers.callsOf("organizations:create")).toEqual([
      {
        sessionToken: TOKEN,
        name: "acme-org-org-starter",
        convexServer: { hosting: "selfHosted", url: "https://starter.example.com", adminKey: "fixture-key" },
        repository: { owner: "Acme-Org", name: "Org_Starter", immutableId: "1001", ownerImmutableId: "2002" },
        pendingConnectionId: "pending-new-1",
      },
    ]);

    // Once organizations:list updates with awaitingFirstDeploy: true, opens Settings-only view
    servers.answer("organizations:list", [
      {
        name: "acme-org-org-starter",
        codeRepositories: [{ owner: "Acme-Org", name: "Org_Starter" }],
        deployingRepository: { owner: "Acme-Org", name: "Org_Starter" },
        convexServer: { hosting: "selfHosted", url: "https://starter.example.com" },
        awaitingFirstDeploy: true,
      },
    ]);
    await app.settle();
    expect(app.texts()).toContain("Awaiting deployment from Acme-Org/Org_Starter");
    expect(app.texts()).not.toContain("Connectors");
    expect(app.texts()).not.toContain("Workflows");
    expect(app.texts()).not.toContain("Billing");
    expect(app.texts()).not.toContain("Teams");
    await app.close();
  });

  test("reuses an existing unattached pending git-host connection and waits for a card on Managed", async () => {
    servers.answer("pendingGitHostConnections:list", [PENDING_CONNECTION]);
    servers.reply("pendingGitHostConnections:listRepositories", async () => ({
      status: "ok",
      account: { id: "42", name: "alex-dev" },
      repositories: [WRITABLE_REPO],
    }));
    servers.answer("billing:mine", { required: true, managed: { status: "needsBilling" }, server: "https://billing.convex.cloud" });
    servers.answer("billing:card", ABSENT);
    servers.reply("billing:setupCard", async () => ({ url: "https://stripe.example.com/setup" }));

    const app = await openOrganizations();
    await app.press("Continue with alex-dev");
    await app.press("Acme-Org/Org_Starter, private");
    expect(app.texts()).toContain("Convex Hosting");
    expect(app.texts()).toContain("⚠ No card");
    await app.press("Add card");
    expect(opened).toEqual(["https://stripe.example.com/setup"]);
    expect(servers.callsOf("billing:setupCard")).toEqual([{ returnUrl: "https://jive.sh/" }]);

    servers.answer("billing:card", { brand: "visa", last4: "4242", expMonth: 8, expYear: 2029 });
    servers.answer("billing:mine", { required: true, managed: { status: "allowed" }, status: "cardOnFile", server: "https://billing.convex.cloud" });
    await app.settle();
    expect(app.texts()).toContain("✓ Visa •••• 4242");
    await app.close();
  });

  describe("whose repositories are loaded page by page", () => {
    const MORE = "Load more repositories";
    const NONE_MATCH = "No writable repositories match that filter.";
    const NONE_LOADED_MATCH = "None of the writable repositories loaded so far match that filter. Load more to keep looking.";
    const STARTER = "Acme-Org/Org_Starter, private";
    const WEBSITE = "Acme-Org/Website, private";
    const page = { status: "ok", account: PENDING_CONNECTION.account };
    const firstAsked = { sessionToken: TOKEN, pendingConnectionId: PENDING_CONNECTION.id };
    const listedIn = (app: DrawnApp) => app.pressable().filter((name) => name.startsWith("Acme-Org/"));
    const openRepositories = async () => {
      const app = await openOrganizations();
      await app.press("Continue with alex-dev");
      return app;
    };

    beforeEach(() => {
      servers.answer("pendingGitHostConnections:list", [PENDING_CONNECTION]);
      servers.reply(REPOSITORIES_PAGE, async () => ({ ...page, repositories: [WRITABLE_REPO, READONLY_REPO], nextCursor: "c2" }));
    });

    test("adds each page after what is shown, without repeats, and keeps the filter", async () => {
      const app = await openRepositories();
      expect(listedIn(app)).toEqual([STARTER]);
      await app.type("Filter repositories", "org_");
      const repositories = [repositoryNamed("Org_Tools"), WRITABLE_REPO, repositoryNamed("Website")];
      servers.reply(REPOSITORIES_PAGE, async () => ({ ...page, repositories, nextCursor: "c3" }));
      await app.press(MORE);
      expect(app.page()).toContain(`"value":"org_"`);
      expect(listedIn(app)).toEqual([STARTER, "Acme-Org/Org_Tools, private"]);
      await app.type("Filter repositories", "");
      expect(listedIn(app)).toEqual([STARTER, "Acme-Org/Org_Tools, private", WEBSITE]);
      servers.reply(REPOSITORIES_PAGE, async () => ({ ...page, repositories: [] }));
      await app.press(MORE);
      expect(listedIn(app)).toEqual([STARTER, "Acme-Org/Org_Tools, private", WEBSITE]);
      expect(app.pressable()).not.toContain(MORE);
      expect(servers.callsOf(REPOSITORIES_PAGE)).toEqual([firstAsked, { ...firstAsked, cursor: "c2" }, { ...firstAsked, cursor: "c3" }]);
      expect(servers.callsOf("pendingGitHostConnections:listRepositories")).toEqual([]);
      await app.close();
    });

    test("says that no repository matches the filter only once every page is loaded", async () => {
      const app = await openRepositories();
      await app.type("Filter repositories", "website");
      expect(app.texts()).toContain(NONE_LOADED_MATCH);
      expect(app.texts()).not.toContain(NONE_MATCH);
      servers.reply(REPOSITORIES_PAGE, async () => ({ ...page, repositories: [] }));
      await app.press(MORE);
      expect(app.texts()).toContain(NONE_MATCH);
      expect(app.texts()).not.toContain(NONE_LOADED_MATCH);
      await app.close();
    });

    test("says that no repository is writable only once every page is loaded", async () => {
      const noneLoaded = "You can’t push to any of the repositories loaded so far. Load more to keep looking.";
      const none = "No writable repositories were found for this account. Create an empty repository on GitHub, then refresh.";
      servers.reply(REPOSITORIES_PAGE, async () => ({ ...page, repositories: [READONLY_REPO], nextCursor: "c2" }));
      const app = await openRepositories();
      expect(app.texts()).toContain(noneLoaded);
      expect(app.texts()).not.toContain(none);
      // An empty page isn't the last one while it says where the next starts.
      servers.reply(REPOSITORIES_PAGE, async () => ({ ...page, repositories: [], nextCursor: "c3" }));
      await app.press(MORE);
      expect(app.texts()).toContain(noneLoaded);
      expect(app.texts()).not.toContain(none);
      servers.reply(REPOSITORIES_PAGE, async () => ({ ...page, repositories: [] }));
      await app.press(MORE);
      expect(app.texts()).toContain(none);
      expect(app.texts()).not.toContain(noneLoaded);
      expect(app.pressable()).not.toContain(MORE);
      await app.close();
    });

    test("starts again from the first page on Refresh, in place of what was loaded", async () => {
      servers.reply(REPOSITORIES_PAGE, async () => ({ ...page, repositories: [READONLY_REPO], nextCursor: "c2" }));
      const app = await openRepositories();
      servers.reply(REPOSITORIES_PAGE, async () => ({ ...page, repositories: [] }));
      await app.press(MORE);
      // The same repository, which the account can push to by now. Kept from before, it would stay out of the list.
      servers.reply(REPOSITORIES_PAGE, async () => ({ ...page, repositories: [{ ...READONLY_REPO, canPush: true }], nextCursor: "c9" }));
      await app.press("Refresh");
      expect(listedIn(app)).toEqual(["Acme-Org/Read_Only, public"]);
      expect(servers.callsOf(REPOSITORIES_PAGE)).toEqual([firstAsked, { ...firstAsked, cursor: "c2" }, firstAsked]);
      await app.press(MORE);
      expect(servers.callsOf(REPOSITORIES_PAGE).slice(-1)).toEqual([{ ...firstAsked, cursor: "c9" }]);
      await app.close();
    });

    test.each([
      {
        failure: "can't be reached",
        answer: unreachable,
        problem: "Couldn’t load more repositories. Couldn’t reach the server. Check your internet connection and try again.",
      },
      {
        failure: "isn't answered",
        answer: unanswered(REPOSITORIES_PAGE),
        problem: "Couldn’t load more repositories. Jive’s server didn’t answer in time. Check your internet connection and try again.",
      },
      {
        failure: "is refused",
        answer: async () => ({ status: "refused", reason: "GitHub didn’t answer." }),
        problem: "Couldn’t load more repositories. GitHub didn’t answer. Retry or connect a different account.",
      },
      {
        failure: "is asked of a server that no longer has pages",
        answer: hasNoPages,
        problem: "Couldn’t load more repositories. Jive’s server ran into an error. Try again in a moment.",
      },
    ])("keeps what is loaded when a later page $failure, and asks for the same one again", async ({ answer, problem }) => {
      const app = await openRepositories();
      servers.reply(REPOSITORIES_PAGE, answer);
      await app.press(MORE);
      expect(app.texts()).toContain(problem);
      expect(listedIn(app)).toEqual([STARTER]);
      expect(app.pressable()).not.toContain(MORE);
      servers.reply(REPOSITORIES_PAGE, async () => ({ ...page, repositories: [repositoryNamed("Website")] }));
      await app.press("Retry");
      expect(app.texts()).not.toContain(problem);
      expect(listedIn(app)).toEqual([STARTER, WEBSITE]);
      expect(servers.callsOf(REPOSITORIES_PAGE)).toEqual([firstAsked, { ...firstAsked, cursor: "c2" }, { ...firstAsked, cursor: "c2" }]);
      expect(servers.callsOf("pendingGitHostConnections:listRepositories")).toEqual([]);
      await app.close();
    });

    test("asks once for a page that is pressed twice, and its answer changes nothing once a loaded repository is chosen", async () => {
      const answer = Promise.withResolvers<unknown>();
      const nextPage = { ...page, repositories: [repositoryNamed("Website")] };
      const app = await openRepositories();
      servers.reply(REPOSITORIES_PAGE, () => answer.promise);
      await app.pressTwice(MORE);
      expect(servers.callsOf(REPOSITORIES_PAGE)).toEqual([firstAsked, { ...firstAsked, cursor: "c2" }]);
      expect(app.texts()).toContain("Loading more repositories…");
      expect(app.pressable()).not.toContain(MORE);
      await app.press(STARTER);
      answer.resolve(nextPage);
      await app.settle();
      expect(app.texts()).toContain("3. Organization details");
      await app.press("Change repository");
      expect(listedIn(app)).toEqual([STARTER]);
      servers.reply(REPOSITORIES_PAGE, async () => nextPage);
      await app.press(MORE);
      expect(listedIn(app)).toEqual([STARTER, WEBSITE]);
      await app.close();
    });

    test.each([
      { arrives: "arrives", settle: (answer: PromiseWithResolvers<unknown>) => answer.resolve({ ...page, repositories: [repositoryNamed("Website")] }) },
      { arrives: "fails", settle: (answer: PromiseWithResolvers<unknown>) => answer.reject(new TypeError("Network request failed")) },
    ])("shows nothing of a page that $arrives after the account was changed", async ({ settle }) => {
      const answer = Promise.withResolvers<unknown>();
      const app = await openRepositories();
      servers.reply(REPOSITORIES_PAGE, () => answer.promise);
      await app.press(MORE);
      await app.press("Change account");
      const shown = app.page();
      settle(answer);
      await app.settle();
      expect(app.page()).toBe(shown);
      expect(app.pressable()).toContain("Continue with alex-dev");
      await app.close();
    });

    test("keeps the loaded pages when going back from the details", async () => {
      const app = await openRepositories();
      servers.reply(REPOSITORIES_PAGE, async () => ({ ...page, repositories: [repositoryNamed("Website")], nextCursor: "c3" }));
      await app.press(MORE);
      await app.press(WEBSITE);
      await app.press("Change repository");
      expect(listedIn(app)).toEqual([STARTER, WEBSITE]);
      await app.press(MORE);
      expect(servers.callsOf(REPOSITORIES_PAGE).slice(-1)).toEqual([{ ...firstAsked, cursor: "c3" }]);
      await app.close();
    });

    test.each([
      { says: "only Server Error, as in production", answer: hasNoPages },
      { says: "that it has no such function", answer: failing(`Could not find public function for '${REPOSITORIES_PAGE}'`) },
    ])("shows the one list of a server without pages that says $says, with nothing more to load", async ({ answer }) => {
      servers.reply(REPOSITORIES_PAGE, answer);
      servers.reply("pendingGitHostConnections:listRepositories", async () => ({ ...page, repositories: [WRITABLE_REPO, READONLY_REPO] }));
      const app = await openRepositories();
      expect(listedIn(app)).toEqual([STARTER]);
      expect(app.pressable()).not.toContain(MORE);
      await app.type("Filter repositories", "website");
      expect(app.texts()).toContain(NONE_MATCH);
      expect(servers.callsOf("pendingGitHostConnections:listRepositories")).toEqual([firstAsked]);
      await app.close();
    });

    test("says why the first page didn't load, without asking for the one list", async () => {
      servers.reply(REPOSITORIES_PAGE, unreachable);
      const app = await openRepositories();
      expect(app.texts()).toContain("Couldn’t load repositories. Couldn’t reach the server. Check your internet connection and try again.");
      expect(servers.callsOf("pendingGitHostConnections:listRepositories")).toEqual([]);
      servers.reply(REPOSITORIES_PAGE, async () => ({ ...page, repositories: [WRITABLE_REPO] }));
      await app.press("Retry");
      expect(listedIn(app)).toEqual([STARTER]);
      await app.close();
    });
  });

  test("falls back cleanly to Name + Convex Hosting on pre-0.74.0 servers without pendingGitHostConnections", async () => {
    servers.fail("pendingGitHostConnections:options", new Error("Could not find public function for 'pendingGitHostConnections:options'"));
    servers.reply("organizations:create", refusing("That name is taken."));
    const app = await openOrganizations();
    expect(app.texts()).toContain("Convex Hosting");
    expect(app.texts()).not.toContain("Hosting");
    await app.press("Self-hosted");
    await app.type("Name", " band ");
    await app.type("Server address", " https://band.example.com ");
    await app.type("Admin key", " fixture-key ");
    await app.press("Create");
    expect(app.texts()).toContain("Couldn’t create this organization. The server couldn’t complete that request. Try again in a moment.");
    servers.reply("organizations:create", async () => ({ name: "band", convexServer: BAND.convexServer }));
    await app.press("Create");
    servers.answer("organizations:list", [BAND]);
    await app.settle();
    expect(servers.callsOf("organizations:create")).toEqual([
      { sessionToken: TOKEN, name: "band", convexServer: { hosting: "selfHosted", url: "https://band.example.com", adminKey: "fixture-key" } },
      { sessionToken: TOKEN, name: "band", convexServer: { hosting: "selfHosted", url: "https://band.example.com", adminKey: "fixture-key" } },
    ]);
    await app.close();
  });
});

describe("Settings and pre-deployed state", () => {
  const SSH_KEY = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIMockKeyData1234567890 jive.sh";

  test("shows Repository, Convex Hosting, Server, SSH key with Copy, and Leave/Remove actions", async () => {
    servers.answer("keys:sshPublicKey", { publicKey: SSH_KEY });
    servers.answer("teams:listMemberships", { teams: [], memberships: [], callerTeams: [], canManage: false });
    servers.reply("organizationMemberships:remove", async () => ABSENT);
    const app = await openOrganizations();
    await app.press("Settings");

    expect(app.texts()).toContain("studio/organization");
    expect(app.texts()).toContain("Convex Hosting");
    expect(app.texts()).toContain("Managed");
    expect(app.texts()).toContain("https://studio.convex.cloud");
    expect(app.texts()).toContain(SSH_KEY);
    expect(app.texts()).not.toContain("Not bound");
    expect(app.texts()).not.toContain("Bind repository");

    await app.press("Copy SSH key");
    expect(opened).toEqual(["copied " + SSH_KEY]);
    expect(app.texts()).toContain("Copied");

    // Owner with another owner can leave after confirmation
    await app.press("Leave organization");
    expect(app.texts()).toContain("Leave studio?");
    await app.press("Cancel");
    await app.press("Leave organization");
    await app.press("Confirm leave organization");
    expect(servers.callsOf("organizationMemberships:remove")).toEqual([{ sessionToken: TOKEN, name: "studio", username: "amber-river-stone" }]);
    await app.close();
  });

  test("disables Leave for sole owner, allows removing a self-hosted org, and degrades gracefully when SSH key is unavailable", async () => {
    servers.answer("organizations:list", [BAND]);
    servers.answer("organizationMemberships:list", {
      role: "owner",
      users: [{ username: "amber-river-stone", role: "owner", you: true }],
    });
    servers.fail("keys:sshPublicKey", new Error("Could not find public function for 'keys:sshPublicKey'"));
    servers.reply("organizations:remove", async () => ABSENT);
    const app = await openOrganizations();
    await app.press("Settings");

    expect(app.texts()).toContain("band/org");
    expect(app.texts()).toContain("Self-hosted");
    expect(app.texts()).toContain("https://band.example.com");
    expect(app.texts()).toContain("Not supported by this organization’s server yet.");
    expect(app.texts()).toContain("Add another owner in Teams before leaving this organization.");

    await app.press("Remove organization");
    expect(app.texts()).toContain("Remove band?");
    await app.press("Confirm remove organization");
    expect(servers.callsOf("organizations:remove")).toEqual([{ sessionToken: TOKEN, name: "band" }]);
    await app.close();
  });

  test("shows ONLY Settings with Awaiting deployment banner while awaitingFirstDeploy is true, then reveals all 5 tabs", async () => {
    const awaiting = { ...STUDIO, awaitingFirstDeploy: true };
    servers.answer("organizations:list", [awaiting]);
    servers.answer("keys:sshPublicKey", { publicKey: SSH_KEY });
    const app = await openOrganizations();

    expect(app.texts()).toContain("Awaiting deployment from studio/organization");
    expect(app.texts()).toContain("Open GitHub Actions");
    expect(app.texts()).toContain("Available after the first deploy completes.");
    expect(app.texts()).not.toContain("Connectors");
    expect(app.texts()).not.toContain("Workflows");
    expect(app.texts()).not.toContain("Billing");
    expect(app.texts()).not.toContain("Teams");
    expect(servers.asked.some(({ name }) => name === "keys:sshPublicKey")).toBe(false);

    // Once first deploy lands, awaitingFirstDeploy becomes false and all 5 tabs appear
    servers.answer("organizations:list", [STUDIO]);
    await app.settle();
    expect(app.texts()).toContain("Connectors");
    expect(app.texts()).toContain("Workflows");
    expect(app.texts()).toContain("Billing");
    expect(app.texts()).toContain("Teams");
    expect(app.texts()).toContain("Settings");
    expect(app.texts()).not.toContain("Awaiting deployment from studio/organization");
    await app.close();
  });
});

describe("Teams", () => {
  const MISSING_TEAMS_FUNCTION = new Error("Could not find public function for 'teams:listMemberships'");
  const TEAM_USERS = {
    role: "owner",
    users: [
      { accountId: "acc-owner", username: "amber-river-stone", role: "owner", you: true },
      { accountId: "acc-cedar", username: "cedar", role: "member", you: false },
      { accountId: "acc-birch", username: "birch", role: "owner", you: false },
    ],
  };
  const ADMIN_TEAM_SUMMARY = { name: "admin", isDefault: false, capabilities: [], passkeys: [], resourceGrants: [] };
  const ENGINEERING_TEAM_SUMMARY = { name: "engineering", isDefault: false, capabilities: [], passkeys: [], resourceGrants: [] };
  const EMPTY_TEAMS = { teams: [], memberships: [], callerTeams: [], canManage: true };
  const POPULATED_TEAMS = {
    teams: [ADMIN_TEAM_SUMMARY, ENGINEERING_TEAM_SUMMARY],
    memberships: [
      { account: "acc-owner", teams: ["admin"] },
      { account: "acc-cedar", teams: ["engineering"] },
      { account: "acc-birch", teams: ["admin"] },
    ],
    callerTeams: ["admin"],
    canManage: true,
  };

  test("lets an owner change roles, remove and add", async () => {
    for (const name of ["setRole", "remove", "add"]) servers.reply("organizationMemberships:" + name, async () => ABSENT);
    servers.answer("organizationMemberships:list", { ...OWNER, users: OWNER.users.slice(0, 2) });
    servers.fail("teams:listMemberships", MISSING_TEAMS_FUNCTION);
    const app = await openOrganizations();
    await walk(app, [
      ["the users", () => app.press("Teams")],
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
    servers.fail("teams:listMemberships", MISSING_TEAMS_FUNCTION);
    const app = await openOrganizations();
    await walk(app, [["a member", () => app.press("Teams")]]);
  });

  test("goes back to the organizations when the person leaves", async () => {
    servers.fail("teams:listMemberships", MISSING_TEAMS_FUNCTION);
    servers.reply("organizationMemberships:remove", async () => ABSENT);
    const app = await openOrganizations();
    await app.press("Teams");
    await app.press("Remove amber-river-stone");
    await app.press("Remove amber-river-stone for good");
    expect(app.tree()).toContain(`"aria-label":"Connectors","aria-selected":true`);
    await app.close();
  });

  test("says when they can't be read", async () => {
    servers.fail("organizationMemberships:list", new TypeError("Network request failed"));
    const app = await openOrganizations();
    await walk(app, [["out of reach", () => app.press("Teams")]]);
  });

  test("keeps existing members and Add user out of legacy mode while teams are pending, then updates without a page reload", async () => {
    servers.answer("organizationMemberships:list", TEAM_USERS);
    const app = await openOrganizations();
    await app.press("Teams");

    expect(app.texts()).toContain("amber-river-stone");
    expect(app.texts()).toContain("cedar");
    expect(app.texts()).toContain("birch");
    expect(app.texts()).toContain("Loading organization teams…");
    expect(app.texts()).toContain("Loading teams…");
    expect(app.texts()).not.toContain("Make owner");
    expect(app.texts()).not.toContain("Make member");
    expect(app.texts()).not.toContain("Role");
    expect(app.pressable()).not.toContain("Make cedar Owner");
    expect(app.pressable()).not.toContain("Make birch Member");
    expect(app.pressable()).not.toContain("Edit teams for cedar");
    expect(app.pressable()).not.toContain("Remove cedar");
    expect(app.pressable()).not.toContain("Add");
    expect(app.page()).not.toContain(`"role":"radiogroup"`);
    expect(app.page()).toContain(`"aria-disabled":true`);

    servers.answer("teams:listMemberships", POPULATED_TEAMS);
    await app.settle();

    expect(app.texts()).not.toContain("Loading organization teams…");
    expect(app.texts()).toContain("admin");
    expect(app.texts()).toContain("engineering");
    expect(app.pressable()).toContain("Edit teams for cedar");
    expect(app.pressable()).toContain("Remove cedar");
    expect(app.pressable()).toContain("Add");
    expect(app.pressable()).not.toContain("Make cedar Owner");
    expect(app.texts()).not.toContain("Role");
    await app.close();
  });

  test.each([
    { name: "network error", error: new TypeError("Network request failed") },
    {
      name: "server error",
      error: new ConvexServerFault({ server: "organization:studio", kind: "serverError", cause: new Error("[Request ID: 0a1b] Server Error") }),
    },
  ])("shows failed teams state on $name with Retry recovery without page reload and offers no legacy controls", async ({ error }) => {
    let attempts = 0;
    servers.answer("organizationMemberships:list", TEAM_USERS);
    servers.answerWith("teams:listMemberships", () => {
      attempts++;
      return attempts === 1 ? error : POPULATED_TEAMS;
    });
    const app = await openOrganizations();
    await app.press("Teams");

    expect(app.texts()).toContain("amber-river-stone");
    expect(app.texts()).toContain("cedar");
    expect(app.texts()).toContain("birch");
    expect(app.texts().some((text) => text.startsWith("Couldn’t load organization teams."))).toBe(true);
    expect(app.texts()).toContain("Teams couldn’t be loaded. Retry above before adding a user.");
    expect(app.texts()).not.toContain("Failed");
    expect(app.texts()).not.toContain("Make owner");
    expect(app.texts()).not.toContain("Make member");
    expect(app.texts()).not.toContain("Role");
    expect(app.pressable()).toContain("Retry");
    expect(app.pressable()).not.toContain("Make cedar Owner");
    expect(app.pressable()).not.toContain("Make birch Member");
    expect(app.pressable()).not.toContain("Edit teams for cedar");
    expect(app.pressable()).not.toContain("Remove cedar");
    expect(app.pressable()).not.toContain("Add");

    await app.press("Retry");

    expect(attempts).toBe(2);
    expect(app.texts().some((text) => text.startsWith("Couldn’t load organization teams."))).toBe(false);
    expect(app.pressable()).not.toContain("Retry");
    expect(app.texts()).toContain("admin");
    expect(app.texts()).toContain("engineering");
    expect(app.pressable()).toContain("Edit teams for cedar");
    expect(app.pressable()).toContain("Add");
    expect(app.pressable()).not.toContain("Make cedar Owner");
    expect(app.texts()).not.toContain("Role");
    await app.close();
  });

  test("shows unavailable teams error without Retry or legacy controls when the organization has no server", async () => {
    servers.answer("organizations:list", [BARE]);
    servers.answer("organizationMemberships:list", TEAM_USERS);
    const app = await openOrganizations();
    await app.press("Teams");

    expect(app.texts()).toContain(
      "Couldn’t load organization teams. This organization doesn’t have a server set up for teams yet. Ask an organization owner to connect a server, or try again later.",
    );
    expect(app.texts()).toContain("Connect a server for this organization before adding a user.");
    expect(app.pressable()).not.toContain("Retry");
    expect(app.pressable()).not.toContain("Make cedar Owner");
    expect(app.pressable()).not.toContain("Edit teams for cedar");
    expect(app.pressable()).not.toContain("Remove cedar");
    expect(app.pressable()).not.toContain("Add");
    expect(app.texts()).not.toContain("Role");
    await app.close();
  });

  test("shows a valid empty team list without falling back to legacy controls, and lets an owner add or remove members", async () => {
    servers.answer("organizationMemberships:list", TEAM_USERS);
    servers.answer("teams:listMemberships", EMPTY_TEAMS);
    servers.reply("organizationMemberships:add", async () => ({ accountId: "acc-elm", username: "elm" }));
    servers.reply("teams:removeMember", async () => ABSENT);
    servers.reply("organizationMemberships:remove", async () => ABSENT);
    const app = await openOrganizations();
    await app.press("Teams");

    expect(app.texts()).toContain("No teams are configured in this organization yet.");
    expect(app.texts()).toContain("No teams");
    expect(app.texts()).toContain("No teams are configured in this organization yet. New users are added without teams.");
    expect(app.texts()).not.toContain("Make owner");
    expect(app.texts()).not.toContain("Make member");
    expect(app.texts()).not.toContain("Role");
    expect(app.texts()).not.toContain("Owner");
    expect(app.texts()).not.toContain("Member");
    expect(app.pressable()).not.toContain("Make cedar Owner");
    expect(app.pressable()).not.toContain("Edit teams for cedar");
    expect(app.pressable()).toContain("Remove cedar");
    expect(app.pressable()).toContain("Add");

    await app.type("Username", " elm ");
    await app.press("Add");
    expect(servers.callsOf("organizationMemberships:add")).toEqual([{ sessionToken: TOKEN, name: "studio", username: "elm", role: "member" }]);
    expect(servers.callsOf("teams:setMemberTeams")).toEqual([]);

    await app.press("Remove cedar");
    await app.press("Remove cedar for good");
    expect(servers.callsOf("teams:removeMember")).toEqual([{ account: "acc-cedar" }]);
    expect(servers.callsOf("organizationMemberships:remove")).toEqual([{ sessionToken: TOKEN, name: "studio", username: "cedar" }]);
    await app.close();
  });

  test("manages populated teams for existing members and Add user while preserving last-admin protection", async () => {
    servers.answer("organizationMemberships:list", TEAM_USERS);
    servers.answer("teams:listMemberships", POPULATED_TEAMS);
    servers.reply("teams:setMemberTeams", async () => ({ account: "acc-cedar", teams: ["admin", "engineering"] }));
    servers.reply("organizationMemberships:setRole", async () => ABSENT);
    servers.reply("organizationMemberships:add", async () => ({ accountId: "acc-elm", username: "elm" }));
    servers.reply("teams:removeMember", async () => {
      throw new ConvexError({ tag: "LastAdminRefused", message: "An organization keeps at least one member in the admin team." });
    });
    const app = await openOrganizations();
    await app.press("Teams");

    expect(app.texts()).toContain("admin");
    expect(app.texts()).toContain("engineering");
    expect(app.texts()).not.toContain("Make owner");
    expect(app.texts()).not.toContain("Make member");
    expect(app.texts()).not.toContain("Role");
    expect(app.texts()).not.toContain("Showing saved teams until this organization’s server responds.");

    await app.press("Edit teams for cedar");
    await app.tick("admin");
    await app.press("Save teams for cedar");
    expect(servers.callsOf("teams:setMemberTeams")).toEqual([{ account: "acc-cedar", teams: ["admin", "engineering"] }]);
    expect(servers.callsOf("organizationMemberships:setRole")).toEqual([{ sessionToken: TOKEN, name: "studio", username: "cedar", role: "owner" }]);

    await app.type("Username", "elm");
    await app.tick("engineering");
    await app.press("Add");
    expect(servers.callsOf("organizationMemberships:add")).toEqual([{ sessionToken: TOKEN, name: "studio", username: "elm", role: "member" }]);
    expect(servers.callsOf("teams:setMemberTeams")).toEqual([
      { account: "acc-cedar", teams: ["admin", "engineering"] },
      { account: "acc-elm", teams: ["engineering"] },
    ]);

    await app.press("Remove birch");
    await app.press("Remove birch for good");
    expect(app.texts()).toContain(
      "Couldn’t remove this user. An organization must keep at least one admin. Add another member to the admin team before making this change.",
    );
    expect(servers.callsOf("organizationMemberships:remove")).toEqual([]);
    await app.close();
  });

  test("keeps saved team data in teams mode with a stale notice during transient outages and recovers live without reload", async () => {
    servers.answer("organizationMemberships:list", TEAM_USERS);
    servers.answer("teams:listMemberships", POPULATED_TEAMS);
    const app = await openOrganizations();
    await app.press("Teams");
    expect(app.texts()).not.toContain("Showing saved teams until this organization’s server responds.");

    servers.fail("teams:listMemberships", new TypeError("Network request failed"));
    await app.settle();

    expect(app.texts()).toContain("Showing saved teams until this organization’s server responds.");
    expect(app.texts()).toContain("admin");
    expect(app.texts()).toContain("engineering");
    expect(app.pressable()).toContain("Edit teams for cedar");
    expect(app.pressable()).toContain("Add");
    expect(app.texts()).not.toContain("Make owner");
    expect(app.texts()).not.toContain("Make member");
    expect(app.texts()).not.toContain("Role");

    servers.answer("teams:listMemberships", {
      ...POPULATED_TEAMS,
      teams: [...POPULATED_TEAMS.teams, { name: "support", isDefault: false, capabilities: [], passkeys: [], resourceGrants: [] }],
    });
    await app.settle();

    expect(app.texts()).not.toContain("Showing saved teams until this organization’s server responds.");
    expect(app.texts()).toContain("support");
    await app.close();
  });

  test("supports non-owner manager, read-only member, and owner-without-team-manage views without legacy controls", async () => {
    servers.answer("organizationMemberships:list", { ...TEAM_USERS, role: "member" });
    servers.answer("teams:listMemberships", POPULATED_TEAMS);
    const manager = await openOrganizations();
    await manager.press("Teams");
    expect(manager.texts()).toContain("admin");
    expect(manager.texts()).toContain("engineering");
    expect(manager.pressable()).toContain("Edit teams for cedar");
    expect(manager.pressable()).not.toContain("Remove cedar");
    expect(manager.pressable()).not.toContain("Add");
    expect(manager.texts()).not.toContain("Username");
    expect(manager.texts()).not.toContain("Make owner");
    expect(manager.texts()).not.toContain("Role");
    await manager.close();

    await resetApp();
    servers.answer("organizations:list", [STUDIO, BAND, BARE]);
    servers.answer("organizationMemberships:list", { ...TEAM_USERS, role: "member" });
    servers.answer("packageIndex:list", []);
    servers.answer("pendingGitHostConnections:options", [GITHUB_OPTION]);
    servers.answer("pendingGitHostConnections:list", []);
    servers.answer("teams:listMemberships", { ...POPULATED_TEAMS, canManage: false });
    const readOnly = await openOrganizations();
    await readOnly.press("Teams");
    expect(readOnly.texts()).toContain("admin");
    expect(readOnly.texts()).toContain("engineering");
    expect(readOnly.pressable()).not.toContain("Edit teams for cedar");
    expect(readOnly.pressable()).not.toContain("Remove cedar");
    expect(readOnly.pressable()).not.toContain("Add");
    expect(readOnly.texts()).not.toContain("Username");
    expect(readOnly.texts()).not.toContain("Make owner");
    expect(readOnly.texts()).not.toContain("Role");
    await readOnly.close();

    await resetApp();
    servers.answer("organizations:list", [STUDIO, BAND, BARE]);
    servers.answer("organizationMemberships:list", { ...TEAM_USERS, role: "member" });
    servers.answer("packageIndex:list", []);
    servers.answer("pendingGitHostConnections:options", [GITHUB_OPTION]);
    servers.answer("pendingGitHostConnections:list", []);
    const readOnlyUnresolved = await openOrganizations();
    await readOnlyUnresolved.press("Teams");
    expect(readOnlyUnresolved.texts()).toContain("Loading organization teams…");
    expect(readOnlyUnresolved.texts()).toContain("cedar");
    expect(readOnlyUnresolved.texts()).not.toContain("Username");
    expect(readOnlyUnresolved.pressable()).not.toContain("Make cedar Owner");
    expect(readOnlyUnresolved.pressable()).not.toContain("Add");
    servers.fail("teams:listMemberships", new TypeError("Network request failed"));
    await readOnlyUnresolved.settle();
    expect(readOnlyUnresolved.texts().some((text) => text.startsWith("Couldn’t load organization teams."))).toBe(true);
    expect(readOnlyUnresolved.pressable()).toContain("Retry");
    expect(readOnlyUnresolved.texts()).not.toContain("Username");
    expect(readOnlyUnresolved.pressable()).not.toContain("Make cedar Owner");
    expect(readOnlyUnresolved.pressable()).not.toContain("Edit teams for cedar");
    await readOnlyUnresolved.close();

    await resetApp();
    servers.answer("organizations:list", [STUDIO, BAND, BARE]);
    servers.answer("organizationMemberships:list", TEAM_USERS);
    servers.answer("packageIndex:list", []);
    servers.answer("pendingGitHostConnections:options", [GITHUB_OPTION]);
    servers.answer("pendingGitHostConnections:list", []);
    servers.answer("teams:listMemberships", { ...POPULATED_TEAMS, canManage: false });
    servers.reply("organizationMemberships:add", async () => ({ accountId: "acc-elm", username: "elm" }));
    const ownerNonManager = await openOrganizations();
    await ownerNonManager.press("Teams");
    expect(ownerNonManager.texts()).toContain("Only organization admins can assign teams. New users are added without teams.");
    expect(ownerNonManager.pressable()).toContain("Remove cedar");
    expect(ownerNonManager.pressable()).not.toContain("Edit teams for cedar");
    expect(ownerNonManager.pressable()).not.toContain("Make cedar Owner");
    expect(ownerNonManager.texts()).not.toContain("Role");
    await ownerNonManager.type("Username", "elm");
    await ownerNonManager.press("Add");
    expect(servers.callsOf("organizationMemberships:add")).toEqual([{ sessionToken: TOKEN, name: "studio", username: "elm", role: "member" }]);
    expect(servers.callsOf("teams:setMemberTeams")).toEqual([]);
    await ownerNonManager.close();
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

  test("shows active tier, usage vs limits, tier comparison, payer and card without Hosting row", async () => {
    servers.answer("billing:organization", MANAGED_SUMMARY(MEASURED));
    servers.answer("billing:payer", { kind: "account", username: "amber-river-stone", you: true });
    servers.answer("billing:mine", { required: true, managed: { status: "allowed" }, status: "cardOnFile", server: "https://billing.convex.cloud" });
    servers.answer("billing:card", { brand: "visa", last4: "4242", expMonth: 8, expYear: 2029 });
    servers.reply("billing:manageCard", unreachable);
    const app = await openOrganizations();
    await app.press("Billing");
    const rendered = app.tree();
    expect(rendered).not.toContain(`"aria-label":"Hosting"`);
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
      name: "a storage line with the UTC day it was measured on",
      billing: MANAGED_SUMMARY({ ...COMPLETE, lines: [...LINES, { label: "Database storage", unit: "GB", value: 2, measuredOn: Date.UTC(2026, 10, 14) }] }),
      payer: { kind: "jive" },
      expects: "Measured Nov 14",
    },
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
    {
      name: "self-hosted server",
      billing: { hosting: "selfHosted" },
      payer: { kind: "none" },
      expects: "Usage-limit tiers apply only to Jive-managed servers",
    },
    { name: "no server", billing: { hosting: "none" }, payer: { kind: "none" }, expects: "No Convex server is configured" },
  ])("$name", async ({ billing, payer, expects }) => {
    servers.answer("billing:organization", billing);
    servers.answer("billing:payer", payer);
    const app = await openOrganizations();
    await app.press("Billing");
    expect(app.tree()).toContain(expects);
    await app.close();
  });

  test.each([
    {
      name: "waiting for the first sample",
      billing: MANAGED_SUMMARY({ status: "loading" }, { status: "pending" }),
      payer: { kind: "jive" },
      expects: ["Waiting for the first usage sample from Convex. Usage is checked hourly and appears once Convex returns a sample."],
    },
    {
      name: "temporarily unavailable",
      billing: MANAGED_SUMMARY({ status: "unavailable" }),
      payer: { kind: "account", username: "cedar", you: false },
      expects: [
        "Temporarily unavailable",
        "Convex did not return usage metrics for this deployment. Usage is checked hourly and appears once Convex returns a sample.",
      ],
    },
  ])("describes hourly usage checks without a five-minute promise when $name", async ({ billing, payer, expects }) => {
    servers.answer("billing:organization", billing);
    servers.answer("billing:payer", payer);
    const app = await openOrganizations();
    await app.press("Billing");
    const texts = app.texts();
    for (const expected of expects) expect(texts).toContain(expected);
    expect(texts.join("\n")).not.toMatch(/5 minutes|five minutes/i);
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

const OFFER = { provider: "git-host", resourceType: "repository", label: "Repositories", description: "Its repositories", permissions: [] };
const GITHUB = {
  mount: "github",
  system: "github",
  name: "GitHub",
  connectHosts: ["app"],
  connect: CONNECT,
  resourceTypes: ["repository"],
  resourcePermissions: [OFFER],
  connections: [],
};
const account = (connectionId: string, accountName: unknown) => ({ connectionId, accountName, resources: ABSENT, enabled: [OFFER] });
const groups = (...connectors: ReadonlyArray<object>) => ({ canConnect: true, categories: [{ kind: "git-host", name: "Git host", connectors }] });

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
      [
        "signed in",
        async () => {
          await app.press("Edit");
          await app.press("Save & reconnect");
          await Bun.sleep(40);
          await app.settle();
        },
      ],
    ]);
    expect(servers.callsOf("connectors:pollSignIn")).toEqual([{ mount: "github", requestId: "r1" }]);
  });
});
