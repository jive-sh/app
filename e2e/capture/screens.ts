import type { CDPSession, Page } from "playwright";
import { VERIFY_SSH_KEYS } from "../support/connectorSetup";
import { fail, UNREACHABLE } from "../support/playServers";
import {
  ACCOUNT,
  onePage,
  ORGANIZATION,
  organizationNamed,
  PROPOSAL,
  REPOSITORY,
  SETUP_ROW,
  setupGroups,
  TEAMMATE,
  usedConnectorGroups,
  workflowSetupAnswers,
  type Answers,
} from "./answers";
import { ABSENT } from "../../src/testDoubles/absent";
import { today } from "../../src/reviews/skillRefinement";

/** An open page and the ways a screen's steps find things on it. Each wait fails the screen after the page's timeout. */
export interface Visit {
  readonly page: Page;
  readonly devtools: CDPSession;
  readonly press: (button: string) => Promise<void>;
  /** Waits for a button, a text, or a text that matches. */
  readonly button: (name: string) => Promise<void>;
  readonly text: (text: string | RegExp) => Promise<void>;
}

export interface Screen {
  /** The first half of its files' name, and the page it goes on in Figma. */
  readonly area: string;
  readonly screen: string;
  readonly title: string;
  readonly path: string;
  /** Brings the page to the state wanted, and waits until it shows. */
  readonly open: (visit: Visit) => Promise<void>;
  readonly signedOut?: true;
  /** What is answered otherwise than for every screen. */
  readonly answers?: Answers;
  /** What the tab keeps before the page opens. */
  readonly stored?: Readonly<Record<string, string>>;
  /** Captured at a phone's height instead of the page's, for what is laid over the bottom of the window. */
  readonly atWindowHeight?: true;
}

const shows = (text: string | RegExp) => (visit: Visit) => visit.text(text);
const organizationPath = (tab: string) => `/organizations?name=${ORGANIZATION}&tab=${tab}`;
const CONNECTORS = `/organizations?name=${ORGANIZATION}`;
const WORKFLOWS = organizationPath("workflows");
const WORKFLOW = `${WORKFLOWS}&workflow=${today.name}`;
const used: Answers = { "connectors:groups": () => usedConnectorGroups };
const away = () => UNREACHABLE;
const NO_ANSWER = "Couldn’t reach Jive’s server.";

/** The diagram is drawn once it is measured and laid out, and its counts come after that. */
const diagram = async ({ page, text }: Visit) => {
  await page.locator(".jive-activity .flow:not(.measuring) [data-step=judge]").first().waitFor();
  await text("Whole workflow");
};
const dropWorkflows = ({ page }: Visit) => page.getByRole("tablist", { name: "Organization workflow", exact: true }).getByRole("tab").click();
const chooseExampleWorkflow = async (visit: Visit) => {
  const { page, press } = visit;
  await page.getByRole("list", { name: "Workflows", exact: true }).waitFor();
  await dropWorkflows(visit);
  await press("+ Add workflow");
  await press("Workflow");
  await page.getByRole("list", { name: "Workflow options" }).getByRole("button", { name: "Example", exact: true }).click();
  await visit.text("Needs");
};
const addConnection = async ({ press, button }: Visit) => {
  await press("Open GitHub");
  await press("+ Add connection");
  await button("Connect");
};
const chooseRepository = async ({ press, text }: Visit) => {
  await press(`Continue with ${ACCOUNT}`);
  await text(REPOSITORY);
};
const organizationDetails = async (visit: Visit) => {
  await chooseRepository(visit);
  await visit.press(`${REPOSITORY}, private`);
  await visit.text("Convex Hosting");
};
/** A phone, so the website offers the app itself instead of a code for a phone to scan. */
const asPhone = async ({ page, devtools, button }: Visit) => {
  await devtools.send("Emulation.setUserAgentOverride", {
    userAgent: "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Mobile Safari/537.36",
  });
  await page.reload();
  await button("Create an account");
};

const signIn: ReadonlyArray<Screen> = [
  {
    area: "sign-in",
    screen: "signed-out",
    title: "Signed out",
    path: "/",
    signedOut: true,
    open: async (visit) => {
      await asPhone(visit);
      await visit.text("The Jive app");
    },
  },
  {
    area: "sign-in",
    screen: "creating-account",
    title: "Creating an account",
    path: "/",
    signedOut: true,
    // Never answered, so the page stays in this state.
    answers: { "auth:registrationOptions": () => new Promise(() => {}) },
    open: async (visit) => {
      await asPhone(visit);
      await visit.press("Create an account");
      await visit.text("Creating passkey");
    },
  },
  {
    area: "sign-in",
    screen: "sign-in-failed",
    title: "Sign-in failed",
    path: "/",
    signedOut: true,
    open: async (visit) => {
      await asPhone(visit);
      await visit.press("Sign in");
      await visit.text(/^Couldn’t sign in/);
    },
  },
  {
    area: "sign-in",
    screen: "account-failed",
    title: "Account didn’t load",
    path: "/",
    answers: Object.fromEntries(["sessions:renew", "accounts:me", "accounts:preferences"].map((name) => [name, () => fail("Server Error")])),
    open: async ({ text, button }) => {
      await text("Couldn’t load your account.");
      await button("Retry");
    },
  },
  {
    area: "sign-in",
    screen: "approve-request",
    title: "Approve a sign-in request",
    path: "/login?request=pending&approval=fixture-approval",
    signedOut: true,
    open: ({ button }) => button("Approve"),
  },
  {
    area: "sign-in",
    screen: "approve-request-trust",
    title: "Approve a request and trust its machine",
    path: "/login?request=pending",
    open: async ({ page, button }) => {
      await button("Refuse");
      await page.getByRole("checkbox", { name: "Trust this machine" }).click();
      await page.getByRole("textbox", { name: "Nickname" }).waitFor();
    },
  },
  { area: "sign-in", screen: "expired-request", title: "Expired sign-in request", path: "/login?request=expired", open: shows("Sign-In Request Expired") },
  {
    area: "sign-in",
    screen: "ended-request",
    title: "Sign-in request that can’t be approved",
    path: "/login?request=missing",
    signedOut: true,
    open: shows(/^This sign-in request can’t be approved/),
  },
  {
    area: "sign-in",
    screen: "update-required",
    title: "Update required",
    path: "/",
    signedOut: true,
    stored: { "jive.capture.updateRequired": "yes" },
    open: shows("Please update the app"),
  },
];

const account: ReadonlyArray<Screen> = [
  {
    area: "account",
    screen: "sessions",
    title: "Sessions",
    path: "/",
    open: ({ page }) => page.getByRole("group", { name: "Device Work laptop", exact: true }).waitFor(),
  },
  {
    area: "account",
    screen: "sessions-history",
    title: "Sessions, a device’s history open",
    path: "/",
    open: async ({ press, text }) => {
      await press("History of Work laptop");
      await text(/^✓ Approved/);
    },
  },
  {
    area: "account",
    screen: "sessions-forget",
    title: "Sessions, forgetting a device",
    path: "/",
    open: async ({ press, button }) => {
      await press("Forget Work laptop");
      await button("Confirm forget Work laptop");
    },
  },
  {
    area: "account",
    screen: "sessions-failed",
    title: "Sessions didn’t load",
    path: "/",
    answers: { "linkedDevices:list": away },
    open: shows(/^Couldn’t load your devices/),
  },
  { area: "account", screen: "keychain", title: "Keychain", path: "/keychain", open: ({ button }) => button("Rename Laptop passkey") },
  {
    area: "account",
    screen: "keychain-rename",
    title: "Keychain, renaming a passkey",
    path: "/keychain",
    open: async ({ page, press }) => {
      await press("Rename Laptop passkey");
      await page.getByRole("textbox", { name: "Name for Laptop passkey" }).waitFor();
    },
  },
  {
    area: "account",
    screen: "keychain-failed",
    title: "Keychain didn’t load",
    path: "/keychain",
    answers: { "keychain:list": away },
    open: shows(/^Couldn’t load your keychain/),
  },
  {
    area: "account",
    screen: "preferences",
    title: "Preferences",
    path: "/preferences",
    open: ({ page }) => page.getByRole("radiogroup", { name: "Appearance", exact: true }).waitFor(),
  },
  { area: "account", screen: "profile", title: "Profile", path: "/profile", open: shows("author@example.com") },
  {
    area: "account",
    screen: "profile-empty",
    title: "Profile, no Git identity",
    path: "/profile",
    answers: { "accounts:gitIdentity": () => ({ gitUsername: ABSENT, gitEmail: ABSENT }) },
    open: shows("Not set"),
  },
  {
    area: "account",
    screen: "profile-edit",
    title: "Profile, changing the Git identity",
    path: "/profile",
    open: async ({ page, press }) => {
      await press("Change");
      await page.getByRole("textbox", { name: "Git email", exact: true }).waitFor();
    },
  },
];

const newOrganization: ReadonlyArray<Screen> = [
  {
    area: "new-organization",
    screen: "git-host",
    title: "Step 1, connect a repository host",
    path: "/organizations/new",
    answers: { "pendingGitHostConnections:list": () => [] },
    open: ({ button }) => button("Connect GitHub"),
  },
  {
    area: "new-organization",
    screen: "git-host-code",
    title: "Step 1, approve on GitHub",
    path: "/organizations/new",
    answers: { "pendingGitHostConnections:list": () => [] },
    open: async ({ press, text }) => {
      await press("Connect GitHub");
      await text("ORG1-2345");
    },
  },
  { area: "new-organization", screen: "repository", title: "Step 2, select a repository", path: "/organizations/new", open: chooseRepository },
  {
    area: "new-organization",
    screen: "repository-empty",
    title: "Step 2, no repository to select",
    path: "/organizations/new",
    answers: { "pendingGitHostConnections:listRepositories": () => ({ status: "ok", account: { id: "1", name: ACCOUNT }, repositories: [] }) },
    open: async ({ press, text }) => {
      await press(`Continue with ${ACCOUNT}`);
      await text(/^No writable repositories were found/);
    },
  },
  { area: "new-organization", screen: "form", title: "Step 3, details", path: "/organizations/new", open: organizationDetails },
  {
    area: "new-organization",
    screen: "form-self-hosted",
    title: "Step 3, details of a self-hosted server",
    path: "/organizations/new",
    open: async (visit) => {
      await organizationDetails(visit);
      await visit.page.getByRole("radio", { name: "Self-hosted", exact: true }).click();
      await visit.page.getByLabel("Server address", { exact: true }).waitFor();
    },
  },
  {
    area: "new-organization",
    screen: "choose-organization",
    title: "Organization list, with + New",
    path: CONNECTORS,
    answers: { "organizations:list": () => [organizationNamed(ORGANIZATION, false), organizationNamed("acme-studio", false)] },
    open: async ({ page, button }) => {
      await page.getByRole("tablist", { name: "Organization", exact: true }).getByRole("tab").click();
      await button("+ New");
    },
  },
];

const connectors: ReadonlyArray<Screen> = [
  { area: "connectors", screen: "list", title: "Connectors", path: CONNECTORS, open: ({ button }) => button("Open GitHub") },
  {
    area: "connectors",
    screen: "list-empty",
    title: "No connectors",
    path: CONNECTORS,
    answers: { "connectors:groups": () => ({ canConnect: false, categories: [] }), "packageIndex:list": () => [] },
    open: shows("None"),
  },
  {
    area: "connectors",
    screen: "list-failed",
    title: "Connectors didn’t load",
    path: CONNECTORS,
    answers: { "connectors:groups": away },
    open: shows(/^Couldn’t load connectors/),
  },
  {
    area: "connectors",
    screen: "connector",
    title: "One connector with two accounts",
    path: CONNECTORS,
    open: async ({ press, button }) => {
      await press("Open GitHub");
      await button("+ Add connection");
    },
  },
  {
    area: "connectors",
    screen: "connector-not-connected",
    title: "One connector, no account",
    path: CONNECTORS,
    open: async ({ press, text }) => {
      await press("Open DigitalOcean, Not connected");
      await text("No accounts connected.");
    },
  },
  {
    area: "connectors",
    screen: "connector-not-installed",
    title: "One connector, not installed",
    path: CONNECTORS,
    open: async ({ press, text }) => {
      await press("Open maple, Not installed");
      await text(/isn’t installed in/);
    },
  },
  {
    area: "connectors",
    screen: "account",
    title: "One connected account",
    path: CONNECTORS,
    answers: used,
    open: async ({ press, button }) => {
      await press("Open GitHub acme-bot, Connected");
      await button("Edit");
    },
  },
  {
    area: "connectors",
    screen: "account-expired",
    title: "One account, sign-in expired",
    path: CONNECTORS,
    open: async ({ press, text }) => {
      await press("Open GitHub fixture-release-bot, Sign-in expired");
      await text("⚠ Sign-in expired");
    },
  },
  {
    area: "connectors",
    screen: "edit",
    title: "Edit an account",
    path: CONNECTORS,
    answers: used,
    open: async ({ press, button }) => {
      await press("Open GitHub acme-bot, Connected");
      await press("Edit");
      await button("Save & reconnect");
    },
  },
  { area: "connectors", screen: "connect", title: "Add a connection", path: CONNECTORS, answers: used, open: addConnection },
  { area: "connectors", screen: "connect-choice", title: "Add a connection, two ways to sign in", path: CONNECTORS, open: addConnection },
  {
    area: "connectors",
    screen: "connect-code",
    title: "Add a connection, approve the code",
    path: CONNECTORS,
    answers: used,
    open: async (visit) => {
      await addConnection(visit);
      // Disabled until the warning about the permissions is there, which a press waits for.
      await visit.press("Connect");
      await visit.text("FIXT-1111");
    },
  },
  {
    area: "connectors",
    screen: "setup-ssh-key",
    title: "Setup steps, SSH key",
    path: CONNECTORS,
    answers: { "connectors:groups": () => setupGroups },
    open: async ({ press, button }) => {
      await press(SETUP_ROW);
      await button(VERIFY_SSH_KEYS);
    },
  },
  {
    area: "connectors",
    screen: "setup-passkey",
    title: "Setup steps, passkey",
    path: CONNECTORS,
    open: async ({ press, button }) => {
      await press("Open npm fixture-npm-bot, Setup incomplete");
      await button("I've added the key");
    },
  },
];

const workflows: ReadonlyArray<Screen> = [
  {
    area: "workflows",
    screen: "list",
    title: "Workflows",
    path: WORKFLOWS,
    open: async ({ page, text }) => {
      await page.getByRole("list", { name: "Workflows", exact: true }).waitFor();
      await text("Limit: 500");
    },
  },
  { area: "workflows", screen: "list-empty", title: "No workflows", path: WORKFLOWS, answers: { "workflowView:list": () => [] }, open: shows("None") },
  {
    area: "workflows",
    screen: "list-failed",
    title: "Workflows didn’t load",
    path: WORKFLOWS,
    answers: { "workflowView:list": away },
    open: shows(/^Couldn’t load workflows/),
  },
  {
    area: "workflows",
    screen: "list-stopped",
    title: "Workflows, new work stopped",
    path: WORKFLOWS,
    answers: { "workflowView:workflowPause": () => true },
    open: shows("⏸ New work stopped"),
  },
  {
    area: "workflows",
    screen: "choose-workflow",
    title: "Workflow list dropped",
    path: WORKFLOWS,
    open: async (visit) => {
      await visit.page.getByRole("list", { name: "Workflows", exact: true }).waitFor();
      await dropWorkflows(visit);
      await visit.button("+ Add workflow");
    },
  },
  { area: "workflows", screen: "workflow", title: "One workflow with its diagram", path: WORKFLOW, open: diagram },
  {
    area: "workflows",
    screen: "workflow-proposed",
    title: "One workflow, its proposed version",
    path: `${WORKFLOW}&version=${encodeURIComponent(PROPOSAL)}`,
    open: ({ page }) => page.locator(".jive-activity .jive-added").first().waitFor(),
  },
  {
    area: "workflows",
    screen: "workflow-comments",
    title: "One workflow, a step’s comments open",
    path: `${WORKFLOW}&element=step%3Ajudge`,
    atWindowHeight: true,
    open: async (visit) => {
      await diagram(visit);
      await visit.text("Who decides when two candidates tie?");
    },
  },
  {
    area: "workflows",
    screen: "setup-missing-connector",
    title: "Add a workflow, a connector is missing",
    path: WORKFLOWS,
    answers: workflowSetupAnswers(false),
    open: async (visit) => {
      await chooseExampleWorkflow(visit);
      await visit.button("Add git host connector");
      await visit.text("Needs a git-host account that can write to acme-org/primary");
    },
  },
  {
    area: "workflows",
    screen: "setup-connector",
    title: "Add a workflow, adding its connector",
    path: WORKFLOWS,
    answers: workflowSetupAnswers(false),
    open: async (visit) => {
      await chooseExampleWorkflow(visit);
      await visit.press("Add git host connector");
      await visit.button("Back to Example");
    },
  },
  {
    area: "workflows",
    screen: "setup-ready",
    title: "Add a workflow, ready to add",
    path: WORKFLOWS,
    answers: workflowSetupAnswers(true),
    open: async (visit) => {
      await chooseExampleWorkflow(visit);
      await visit.text("acme-org/alternate");
      await visit.page.getByRole("button", { name: "Add workflow", exact: true }).and(visit.page.locator(":enabled")).waitFor();
    },
  },
];

const organization: ReadonlyArray<Screen> = [
  { area: "billing", screen: "billing", title: "Billing", path: organizationPath("billing"), open: shows("Limits per tier") },
  {
    area: "billing",
    screen: "billing-no-server",
    title: "Billing without a server",
    path: organizationPath("billing"),
    answers: { "billing:organization": () => ({ hosting: "none" }) },
    open: shows(/^No Convex server is configured/),
  },
  {
    area: "billing",
    screen: "billing-failed",
    title: "Billing didn’t load",
    path: organizationPath("billing"),
    answers: { "billing:organization": () => fail("Network request failed") },
    open: shows("Couldn't load organization billing"),
  },
  { area: "teams", screen: "teams", title: "Teams", path: organizationPath("teams"), open: ({ button }) => button(`Edit teams for ${TEAMMATE}`) },
  {
    area: "teams",
    screen: "teams-edit",
    title: "Teams, editing a user’s teams",
    path: organizationPath("teams"),
    open: async ({ press, button }) => {
      await press(`Edit teams for ${TEAMMATE}`);
      await button(`Save teams for ${TEAMMATE}`);
    },
  },
  {
    area: "teams",
    screen: "teams-roles",
    title: "Users with roles, no teams yet",
    path: organizationPath("teams"),
    answers: { "teams:listMemberships": () => ({ teams: [], memberships: [], callerTeams: [], canManage: false }) },
    open: ({ button }) => button(`Make ${TEAMMATE} Owner`),
  },
  {
    area: "teams",
    screen: "teams-failed",
    title: "Teams didn’t load",
    path: organizationPath("teams"),
    answers: { "organizationMemberships:list": away },
    open: shows(/^Couldn’t load organization users/),
  },
  { area: "settings", screen: "settings", title: "Settings", path: organizationPath("settings"), open: ({ button }) => button("Copy SSH key") },
  {
    area: "settings",
    screen: "settings-awaiting-deployment",
    title: "Settings before the first deployment",
    path: `/organizations?name=${ORGANIZATION}`,
    answers: { "organizations:list": () => [organizationNamed(ORGANIZATION, true)] },
    open: shows(`Awaiting deployment from ${ORGANIZATION}/studio-org`),
  },
];

/** Opens the first post's comments. */
const openPost = async ({ page, text }: Visit) => {
  await page.getByRole("button", { name: "Comments", exact: true }).first().click();
  await text("Second comment");
};
const community: ReadonlyArray<Screen> = [
  { area: "community", screen: "workflows", title: "Community workflows", path: "/community", open: shows("jive-agentic-workflow-generate-report") },
  {
    area: "community",
    screen: "workflows-empty",
    title: "No community workflows",
    path: "/community",
    answers: { "workflows:list": () => [] },
    open: shows("No workflows"),
  },
  {
    area: "community",
    screen: "workflows-failed",
    title: "Community workflows didn’t load",
    path: "/community",
    answers: { "workflows:list": away },
    open: shows(new RegExp(`^Couldn’t load community workflows. ${NO_ANSWER}`)),
  },
  { area: "community", screen: "feedback-platform", title: "Feedback on the platform, a post open", path: "/community/feedback", open: openPost },
  { area: "community", screen: "feedback-workflows", title: "Feedback on workflows, a post open", path: "/community/feedback/workflows", open: openPost },
  { area: "community", screen: "feedback-connectors", title: "Feedback on connectors, a post open", path: "/community/feedback/connectors", open: openPost },
  { area: "community", screen: "feedback-abstractions", title: "Feedback on abstractions, a post open", path: "/community/feedback/abstractions", open: openPost },
  {
    area: "community",
    screen: "feedback-new-post",
    title: "Feedback, writing a post",
    path: "/community/feedback/workflows",
    open: async ({ page, press }) => {
      await press("New post");
      await page.getByRole("textbox", { name: "Title", exact: true }).waitFor();
    },
  },
  {
    area: "community",
    screen: "feedback-empty",
    title: "Feedback, no posts",
    path: "/community/feedback",
    answers: { "feedback:listPosts": () => onePage([]) },
    open: shows("No posts"),
  },
  {
    area: "community",
    screen: "feedback-failed",
    title: "Feedback didn’t load",
    path: "/community/feedback",
    answers: { "feedback:listPosts": away },
    open: shows(/^Couldn’t load posts/),
  },
];

export const SCREENS: ReadonlyArray<Screen> = [...signIn, ...account, ...newOrganization, ...connectors, ...workflows, ...organization, ...community];
