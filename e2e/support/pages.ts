import { api } from "@jive-sh/server-client";
import type { ConvexHttpClient } from "convex/browser";
import { Effect, Option } from "effect";
import type { Page } from "playwright";
import { inBrowser } from "./browser";
import { pageTools } from "./bundle";
import { seedOrganization, seedOrganizationWithServer } from "./localServer";
import { getStored } from "./read";
import { publishUsage, serveBillingFixture } from "./usage";
import { createMachineKey, openMachineSignInRequest } from "./machine";
import { LISTED_WORKFLOWS, serveWorkflowList } from "./workflowList";

/** Every metric Convex names, each with a figure as long as one gets. */
const EVERY_METRIC = [
  { metric: "functionCalls", unit: "calls", currentMonth: 123_456_789 },
  { metric: "databaseIoGb", unit: "GB", currentMonth: 12345.678 },
  { metric: "dataEgressGb", unit: "GB", currentMonth: 0.00001 },
  { metric: "searchQueryGb", unit: "Query-GB", currentMonth: 12345.678 },
  { metric: "queryMutationComputeGbHours", unit: "GB-hours", currentMonth: 12345.678 },
  { metric: "actionComputeConvexGbHours", unit: "GB-hours", currentMonth: 12345.678 },
  { metric: "actionComputeNodeJsGbHours", unit: "GB-hours", currentMonth: 0 },
  { metric: "actionComputeCpuGbHours", unit: "GB-hours", currentMonth: 1 },
  { metric: "aiGatewayCostDollars", unit: "dollars", currentMonth: 12345.678 },
];

const SESSION_TOKEN_KEY = "jive.session.token";
const PROGRAMS = ["launchd", "agenticloud-connect", "jive"];

/** What a person decides from on the approval page, and the buttons they decide with. */
const APPROVAL = ["Approve Sign-In?", "launchd › agenticloud-connect › jive", "Toronto, Ontario, CA", "203.0.113.7", "Approve"];

/** One page as a person would reach it, with the texts and controls that must be on it. */
export interface OpenPage {
  readonly name: string;
  readonly required: ReadonlyArray<string>;
}

/**
 * Opens every page the website has, signed out and signed in, calling `each` on every one. Signing in is a new account
 * on the local backend, with the browser's software passkey. `tabs` is false for the versions before 0.12.0.
 */
export const walkPages = Effect.fn(function* <R>(input: {
  readonly page: Page;
  readonly origin: string;
  readonly server: ConvexHttpClient;
  readonly siteUrl: string;
  readonly tabs: boolean;
  readonly each: (open: OpenPage) => Effect.Effect<void, string, R>;
}) {
  const { page, origin, server, each } = input;
  const goto = (path: string) => inBrowser(`open ${path}`, () => page.goto(`${origin}${path}`));
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const shows = (text: string) => inBrowser(`show ${text}`, () => page.getByText(text, { exact: false }).first().waitFor());
  const token = () => inBrowser("read the session", async () => Option.getOrThrow(await getStored(page, SESSION_TOKEN_KEY)));
  const signOut = inBrowser("forget the session", () => page.evaluate((key) => sessionStorage.removeItem(key), SESSION_TOKEN_KEY));
  const become = (session: string) =>
    inBrowser("change the session", () => page.evaluate(({ key, value }) => sessionStorage.setItem(key, value), { key: SESSION_TOKEN_KEY, value: session }));
  const settle = Effect.sleep("1500 millis");

  yield* goto("/");
  yield* shows("Create an account");
  yield* settle;
  yield* each({ name: "account, signed out", required: ["Create an account", "Sign in", "Version"] });
  if (input.tabs) {
    for (const path of ["/organizations", "/organizations?name=jive-sh", "/organizations/new"]) {
      yield* goto(path);
      yield* shows("Create an account");
      yield* each({ name: `${path}, signed out`, required: ["Create an account", "Sign in", "Version"] });
    }
  }
  yield* goto("/add-phone?request=a&claim=b");
  yield* shows("Phones only");
  yield* each({ name: "add-phone link, signed out", required: ["Version"] });

  yield* goto("/login");
  yield* inBrowser("create an account", () => button("Create an account").click());
  yield* inBrowser("show this device", () => page.getByRole("group", { name: "This device", exact: true }).waitFor());
  const session = yield* token();
  const key = yield* createMachineKey();
  const machineRequest = () =>
    openMachineSignInRequest({ siteUrl: input.siteUrl, key, osName: "Layout MacBook Pro", previousSessionToken: session, executableNames: PROGRAMS });
  const openRequest = Effect.fn(function* (request: { readonly loginUrl: string }) {
    const url = new URL(request.loginUrl);
    yield* goto(url.pathname + url.search);
    yield* inBrowser("show the request", () => button("Approve").waitFor());
  });

  const untrusted = yield* machineRequest();
  for (const who of ["signed out", "signed in"] as const) {
    yield* who === "signed in" ? become(session) : signOut;
    yield* openRequest(untrusted);
    yield* each({ name: `approval, machine not trusted, ${who}`, required: [...APPROVAL, "⚠ Not trusted", "Trust this machine", "Nickname"] });
    yield* inBrowser("tick Trust this machine", () => page.getByRole("checkbox", { name: "Trust this machine" }).click());
    yield* each({ name: `approval, trust form ticked, ${who}`, required: [...APPROVAL, "⚠ Not trusted", "Trust this machine", "Nickname"] });
    const old = yield* Effect.promise(() => server.action(api.signInRequests.open, { previousSessionToken: session }));
    yield* openRequest(old);
    yield* each({ name: `approval, unknown machine, ${who}`, required: ["⚠ unknown", "0.12 or older", "Approve"] });
    const plain = yield* Effect.promise(() => server.action(api.signInRequests.open, {}));
    yield* openRequest(plain);
    yield* each({ name: `approval, no machine, ${who}`, required: ["Approve"] });
  }
  yield* become(session);
  yield* openRequest(untrusted);
  yield* inBrowser("trust the machine", () => page.getByRole("checkbox", { name: "Trust this machine" }).click());
  yield* inBrowser("approve", () => button("Approve").click());
  yield* inBrowser("show this device", () => page.getByRole("group", { name: "This device", exact: true }).waitFor());
  const signedIn = yield* token();
  const trusted = yield* machineRequest();
  for (const who of ["signed out", "signed in"] as const) {
    yield* who === "signed in" ? become(signedIn) : signOut;
    yield* openRequest(trusted);
    yield* each({ name: `approval, machine trusted, ${who}`, required: [...APPROVAL, "✓ Trusted"] });
  }

  yield* become(signedIn);
  yield* goto("/");
  yield* inBrowser("list the machine", () => page.getByRole("group", { name: "Device Layout MacBook Pro", exact: true }).waitFor());
  yield* settle;
  const account = [
    "Account",
    "Organizations",
    "Sessions",
    "Keychain",
    "Preferences",
    "This device",
    "Log out",
    "Layout MacBook Pro",
    "✓ Trusted",
    "Add a phone",
    "Version",
  ];
  yield* each({ name: "account, signed in", required: account });
  yield* inBrowser("rename the machine", () => button("Rename Layout MacBook Pro").click());
  yield* each({ name: "account, renaming a machine", required: [...account, "Name for Layout MacBook Pro", "Save", "Cancel"] });
  yield* inBrowser("stop renaming", () => button("Cancel").click());
  yield* inBrowser("open its history", () => button("History of Layout MacBook Pro").click());
  yield* inBrowser("show its history", () =>
    page
      .getByText(/^✓ Approved/)
      .first()
      .waitFor(),
  );
  yield* each({ name: "account, a history open", required: [...account, "Hide history of Layout MacBook Pro"] });
  yield* inBrowser("hide it", () => button("Hide history of Layout MacBook Pro").click());
  yield* inBrowser("add a phone", () => button("Add a phone").click());
  yield* inBrowser("show the phone's code", () => page.getByLabel("QR code that signs in the Jive app on your phone").waitFor());
  yield* each({ name: "account, Add a phone's code", required: ["This device", "Log out", "QR code that signs in the Jive app on your phone", "Version"] });
  yield* goto("/keychain");
  yield* inBrowser("show passkeys", () => button("Add a passkey").waitFor());
  yield* each({ name: "keychain", required: ["Account", "Sessions", "Keychain", "Passkeys", "Add a passkey", "Version"] });
  yield* inBrowser("start renaming a passkey", () => button("Rename Passkey").click());
  yield* each({ name: "keychain, renaming a passkey", required: ["Name for Passkey", "Save", "Cancel", "Add a passkey", "Version"] });
  yield* goto("/preferences");
  const preferences = [
    "Account",
    "Organizations",
    "Sessions",
    "Keychain",
    "Preferences",
    "Tab style",
    "Flat",
    "Boxed",
    "Appearance",
    "System",
    "Light",
    "Dark",
    "Version",
  ];
  yield* inBrowser("show the preferences", () => page.getByRole("radio", { name: "Boxed", exact: true }).waitFor());
  yield* each({ name: "preferences", required: preferences });
  yield* inBrowser("choose Boxed", () => page.getByRole("radio", { name: "Boxed", exact: true }).click());
  yield* each({ name: "preferences, boxed", required: preferences });
  yield* goto("/keychain");
  yield* inBrowser("show passkeys", () => button("Add a passkey").waitFor());
  yield* each({ name: "keychain, boxed", required: ["Account", "Sessions", "Keychain", "Preferences", "Passkeys", "Add a passkey", "Version"] });
  if (input.tabs) {
    yield* goto("/organizations");
    yield* inBrowser("show an organization", () => page.getByRole("tablist", { name: "Organization", exact: true }).waitFor());
    yield* each({ name: "organization, boxed", required: ["Account", "Organizations", "Version"] });
  }
  yield* goto("/preferences");
  yield* inBrowser("choose Flat", () => page.getByRole("radio", { name: "Flat", exact: true }).click());
  if (!input.tabs) return;

  const run = crypto.randomUUID().slice(0, 8);
  const { username } = yield* Effect.promise(async () => Option.getOrThrow(Option.fromNullOr(await server.query(api.accounts.me, { sessionToken: signedIn }))));
  const names = { plain: `l-plain-${run}`, managed: `l-managed-${run}`, hosted: `l-hosted-${run}` };
  yield* seedOrganization({
    username,
    organizationName: names.plain,
    repository: { repositoryId: `${Date.now()}`, repositoryOwnerId: "920000", owner: "e2e-owner", name: "e2e-repository" },
  });
  const billingFixture = { status: "measured", seedStatus: "complete", metrics: EVERY_METRIC } as const;
  const billingUrl = yield* serveBillingFixture(billingFixture);
  yield* seedOrganizationWithServer({ username, name: names.managed, convexServer: { hosting: "managed", url: billingUrl, team: 4242 } });
  yield* seedOrganizationWithServer({ username, name: names.hosted, convexServer: { hosting: "selfHosted", url: "http://127.0.0.1:3299" } });
  yield* publishUsage({ name: names.managed, usage: billingFixture });
  yield* goto("/organizations");
  yield* inBrowser("drop the list", () => page.getByRole("tablist", { name: "Organization", exact: true }).getByRole("tab").click());
  yield* inBrowser("list the organizations", () => button(names.plain).waitFor());
  yield* each({ name: "organizations, list dropped", required: [names.plain, names.managed, names.hosted, "+ New", "Version"] });
  for (const { name, billingWait, billingRequired, settingsRequired } of [
    {
      name: names.plain,
      billingWait: "No Convex server is configured for this organization yet.",
      billingRequired: ["No Convex server is configured for this organization yet. Managed servers automatically receive per-deployment usage limits."],
      settingsRequired: ["Convex Hosting", "None"],
    },
    {
      name: names.managed,
      billingWait: "Query and mutation compute",
      billingRequired: ["Plan", "Query and mutation compute"],
      settingsRequired: ["Convex Hosting", "Managed"],
    },
    {
      name: names.hosted,
      billingWait: "Usage-limit tiers apply only to Jive-managed servers.",
      billingRequired: ["Usage-limit tiers apply only to Jive-managed servers. Configure limits directly on your self-hosted Convex deployment."],
      settingsRequired: ["Convex Hosting", "Self-hosted"],
    },
  ]) {
    yield* goto(`/organizations?name=${name}`);
    yield* inBrowser("show the organization", () => page.getByRole("group", { name: `Organization ${name}`, exact: true }).waitFor());
    yield* settle;
    yield* each({
      name: `organization ${name.slice(0, -9)}`,
      required: [
        "Connectors",
        "Billing",
        "Teams",
        "Settings",
        ...(name === names.plain
          ? [
              "Couldn’t load connectors. This organization doesn’t have a server set up for connectors yet. Ask an organization owner to connect a server, or try again later.",
            ]
          : []),
      ],
    });
    yield* goto(`/organizations?name=${name}&tab=billing`);
    if (name === names.managed) {
      yield* inBrowser("show the measured month", () => page.getByRole("group", { name: "This month", exact: true }).waitFor());
    } else {
      yield* inBrowser("show the billing message", () => page.getByText(billingWait, { exact: false }).first().waitFor());
    }
    yield* settle;
    yield* each({ name: `organization ${name.slice(0, -9)}, billing`, required: ["Connectors", "Billing", ...billingRequired] });
    yield* goto(`/organizations?name=${name}&tab=settings`);
    yield* inBrowser("show the settings", () => page.getByRole("group", { name: "Convex Hosting", exact: true }).waitFor());
    yield* settle;
    yield* each({ name: `organization ${name.slice(0, -9)}, settings`, required: ["Connectors", "Settings", ...settingsRequired] });
    yield* inBrowser("open the dropdown", () => page.getByRole("tab", { name, exact: true }).click());
    yield* each({ name: `organization ${name.slice(0, -9)}, dropdown open`, required: ["+ New"] });
  }
  const workflowServer = yield* serveWorkflowList();
  const withWorkflows = `l-workflows-${run}`;
  yield* seedOrganizationWithServer({ username, name: withWorkflows, convexServer: { hosting: "selfHosted", url: workflowServer } });
  yield* inBrowser("answer for the organization's server", async () =>
    page.addInitScript({ content: `${await pageTools()}\nwindow.inPage.installFixtureSocket(${JSON.stringify({ origin: workflowServer })});` }),
  );
  yield* goto(`/organizations?name=${withWorkflows}&tab=workflows`);
  yield* inBrowser("show the workflows", () => page.getByRole("list", { name: "Workflows", exact: true }).waitFor());
  yield* inBrowser("drop the workflow list", () => page.getByRole("tablist", { name: "Organization workflow", exact: true }).getByRole("tab").click());
  yield* inBrowser("list the workflows", () => page.getByRole("list", { name: "Organization workflows", exact: true }).waitFor());
  yield* each({ name: "organization l-workflows, workflow list dropped", required: ["All workflows", ...LISTED_WORKFLOWS, "Version"] });
  yield* goto("/organizations/new");
  yield* inBrowser("show step 1 of new organization", () => button("Connect GitHub").waitFor());
  yield* each({ name: "new organization, git host", required: ["Connect GitHub", "Version"] });
  yield* inBrowser("connect GitHub", () => button("Connect GitHub").click());
  yield* inBrowser("show writable repositories", () => button("e2e-github-user/starter-one, private").waitFor());
  yield* each({ name: "new organization, choose repository", required: ["e2e-github-user/starter-one", "Version"] });
  yield* inBrowser("choose starter-one", () => button("e2e-github-user/starter-one, private").click());
  yield* inBrowser("show the form", () => button("Create").waitFor());
  yield* each({ name: "new organization, managed", required: ["Name", "Convex Hosting", "Managed", "Self-hosted", "Create", "Version"] });
  yield* inBrowser("choose Self-hosted", () => page.getByRole("radio", { name: "Self-hosted", exact: true }).click());
  yield* each({ name: "new organization, self-hosted", required: ["Name", "Convex Hosting", "Server address", "Admin key", "Create", "Version"] });
});
