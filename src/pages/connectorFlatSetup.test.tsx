import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { ABSENT } from "../testDoubles/absent";
import { openApp, opened, platform, resetApp, servers, type DrawnApp } from "../testDoubles/drawnApp";

/** Unified T3-Code-style flat connector setup UX tests (jive-sh/app#48). */

const STUDIO = { name: "studio", codeRepositories: [], convexServer: { hosting: "managed", url: "https://studio.convex.cloud" } };

const NPM_FLAT_STEPS = [
  { id: "connection-type", kind: "connection-type", title: "Choose connection type", doneTitle: "Connection type" },
  { id: "permissions", kind: "permissions", title: "Choose permissions", doneTitle: "Permissions" },
  { id: "sign-in", kind: "sign-in-approve", title: "Sign in at npmjs.com", doneTitle: "Signed in at npmjs.com" },
  {
    id: "passkey:provider",
    kind: "passkey-provider",
    title: "Enable Jive as passkey provider",
    doneTitle: "Jive passkey provider enabled",
    setupStep: "passkey",
    rpId: "www.npmjs.com",
  },
  {
    id: "passkey:register",
    kind: "passkey-register",
    title: "Add passkey in npm 2FA settings",
    doneTitle: "Passkey added",
    description: "Open npm 2FA settings, tap Add Security Key, and pick Jive (studio).",
    setupStep: "passkey",
    rpId: "www.npmjs.com",
  },
  {
    id: "passkey:verify",
    kind: "passkey-verify",
    title: "Verify passkey",
    doneTitle: "Passkey verified",
    description: "Confirm the passkey is registered on npm.",
    setupStep: "passkey",
    rpId: "www.npmjs.com",
  },
];

const NPM_PACKAGES = {
  provider: "package-registry",
  resourceType: "package",
  label: "Packages",
  description: "npm packages",
  permissions: ["publish", "administer"],
  permissionCapabilities: {
    publish: ["Create new packages", "Register initial trusted publishers", "Read trusted publishers", "Issue CI publish tokens"],
    administer: ["Update trusted publishers on existing packages", "Change package visibility", "Unpublish packages"],
  },
  neededBy: {
    workflows: ["dependencyUpdates"],
    repositories: ["jive-sh/jive-abstract-organization", "jive-sh/jive-connector-github"],
  },
};

const NPM_ORGS = {
  provider: "package-registry",
  resourceType: "organization",
  label: "Organizations",
  description: "npm organizations",
  permissions: ["read"],
  permissionCapabilities: {
    read: ["Check membership of your npm organizations"],
  },
  neededBy: {
    workflows: [],
    repositories: [],
  },
};

const NPM_CONNECTOR = {
  mount: "npm",
  system: "npm",
  name: "npm",
  connectHosts: ["app"],
  connect: ABSENT,
  connectOptions: [
    {
      id: "account",
      label: "Account (device sign-in)",
      description: "Sign in with your npm account.",
      canonicalType: "account",
      signInHost: "npmjs.com",
      deviceCodeHasUserCode: false,
      inputs: [],
      steps: [{ kind: "device-code" }, { kind: "done" }],
      flatSteps: NPM_FLAT_STEPS,
    },
  ],
  resourceTypes: ["package", "organization"],
  resourcePermissions: [NPM_PACKAGES, NPM_ORGS],
  connections: [],
};

const NPM_PASSKEY_SETUP = {
  _tag: "OrganizationPasskey",
  step: "passkey",
  rpId: "www.npmjs.com",
  url: "https://www.npmjs.com/settings/ozyman42/tfa",
  instructions: "Open npm 2FA settings, tap Add Security Key, and pick Jive (studio).",
  signerConfigured: true,
};

const GITHUB_REPOS = {
  provider: "git-host",
  resourceType: "repository",
  label: "Repositories",
  description: "GitHub repositories",
  permissions: ["read", "write"],
  permissionCapabilities: {
    read: ["Clone repositories"],
    write: ["Push branches and open pull requests"],
  },
  neededBy: {
    workflows: ["release"],
    repositories: [],
  },
};

const GITHUB_PERSONAL_FLAT_STEPS = [
  { id: "connection-type", kind: "connection-type", title: "Choose connection type", doneTitle: "Connection type" },
  { id: "permissions", kind: "permissions", title: "Choose permissions", doneTitle: "Permissions" },
  { id: "sign-in-code", kind: "sign-in-code", title: "Copy sign-in code", doneTitle: "Sign-in code copied" },
  { id: "sign-in-approve", kind: "sign-in-approve", title: "Approve at github.com", doneTitle: "Signed in at github.com" },
  { id: "sshKey", kind: "ssh-key", title: "Set up SSH keys (1-click)", doneTitle: "SSH keys verified", setupStep: "sshKey", canAutomate: true },
];

const GITHUB_CONNECTOR = {
  mount: "github",
  system: "github",
  name: "GitHub",
  connectHosts: ["app"],
  connect: ABSENT,
  connectOptions: [
    {
      id: "personal",
      label: "Personal account",
      description: "Sign in as your GitHub user.",
      canonicalType: "personal",
      signInHost: "github.com",
      deviceCodeHasUserCode: true,
      inputs: [],
      steps: [{ kind: "device-code" }, { kind: "done" }],
      flatSteps: GITHUB_PERSONAL_FLAT_STEPS,
    },
    {
      id: "jive-app",
      label: "Jive GitHub App",
      description: "Short-lived scoped tokens.",
      canonicalType: "app",
      signInHost: "github.com",
      inputs: [{ name: "organization", label: "Organization", input: { _tag: "FreeText" } }],
      steps: [{ kind: "oauth-pkce" }, { kind: "done" }],
      flatSteps: [
        { id: "connection-type", kind: "connection-type", title: "Choose connection type", doneTitle: "Connection type" },
        { id: "permissions", kind: "permissions", title: "Choose permissions", doneTitle: "Permissions" },
        { id: "inputs", kind: "inputs", title: "Configure GitHub App", doneTitle: "GitHub App configured" },
        { id: "sign-in-approve", kind: "sign-in-approve", title: "Approve at github.com", doneTitle: "Signed in at github.com" },
      ],
    },
  ],
  resourceTypes: ["repository"],
  resourcePermissions: [GITHUB_REPOS],
  connections: [],
};

const SSH_SETUP = {
  _tag: "OrganizationSshKey",
  step: "sshKey",
  keyTitle: "Jive - studio",
  instructions: "Add the SSH key twice.",
  url: "https://github.com/settings/ssh/new",
  sshPublicKey: "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAITest jive.sh",
  canAutomate: true,
};

const listed = (connectors: ReadonlyArray<object>, more: object = {}) =>
  servers.answer("connectors:groups", { canConnect: true, categories: [{ kind: "connectors", name: "Connectors", connectors }], ...more });

const openConnectors = async (): Promise<DrawnApp> => {
  const app = await openApp();
  await app.press("Organizations");
  return app;
};

const expoBefore: unknown = Reflect.get(globalThis, "expo");
const installNativePasskeyProvider = (enabled: boolean) => {
  Reflect.set(globalThis, "expo", {
    modules: {
      JivePasskeyProvider: {
        async syncOrgMasterKey() {},
        async syncOrganizations() {},
        async syncPasskeys() {},
        async clearAll() {},
        getProviderState: async () => ({ enabled, supportsIncrementalUpdates: true, supported: true }),
        isProviderEnabled: async () => enabled,
        openProviderSettings: async () => true,
      },
    },
  });
};

beforeEach(async () => {
  await resetApp();
  servers.answer("organizations:list", [STUDIO]);
  servers.answer("organizations:requiredResources", []);
  servers.answer("packageIndex:list", []);
  servers.answer("connectors:request", { warning: "npm signs in your account for 2 hours." });
  servers.reply("sessions:reportPasskeyProvider", async () => ABSENT);
  servers.answer("keys:listPasskeys", []);
});

afterEach(() => {
  Reflect.set(globalThis, "expo", expoBefore);
});

describe("flat progressive stepper (New flow)", () => {
  test("1-option connector pre-completes Step 1, renders bulleted permissions and Needed by, and keeps New across sign-in into passkey steps", async () => {
    installNativePasskeyProvider(true);
    listed([NPM_CONNECTOR]);
    servers.reply("connectors:startSignIn", async () => {
      listed([
        {
          ...NPM_CONNECTOR,
          connections: [
            {
              connectionId: "npm:1",
              canonicalId: "account.ozyman42",
              method: "account",
              accountName: "ozyman42",
              resources: ABSENT,
              enabled: [NPM_PACKAGES],
              status: { _tag: "SetupIncomplete", missing: ["passkey"] },
              setup: [NPM_PASSKEY_SETUP],
              flatSteps: NPM_FLAT_STEPS,
            },
          ],
        },
      ]);
      return { status: "completed", step: { kind: "done", connectionId: "npm:1" } };
    });

    const app = await openConnectors();
    await app.press("Open npm, Not connected");
    await app.press("Connect");

    // Breadcrumb is ‹ npm / New (no "Connectors /"), Step 1 pre-completed ✓, active step is Step 2 of 6
    const texts = app.texts();
    const newBreadcrumb = texts.slice(0, texts.indexOf("Step 2 of 6"));
    expect(newBreadcrumb).not.toContain("‹ Connectors");
    expect(newBreadcrumb).toContain("‹ npm");
    expect(newBreadcrumb).toContain("New");
    expect(app.pressable()).toContain("Back to npm");
    expect(app.pressable()).not.toContain("Back to Connectors");
    expect(texts).not.toContain("New connection");
    expect(texts).toContain("Step 2 of 6");
    expect(texts).toContain("Connection type");
    expect(texts).toContain("Account (device sign-in)");
    expect(texts).toContain("Choose permissions");

    // Monospace permission names + bulleted capabilities
    expect(app.page()).toMatch(/"fontFamily":"mono"[^\n]*\n\s*"publish"/);
    expect(app.page()).toMatch(/"fontFamily":"mono"[^\n]*\n\s*"administer"/);
    expect(texts).toContain("Create new packages");
    expect(texts).toContain("Update trusted publishers on existing packages");

    // Needed by with Workflows & Repositories subsections; Organizations has no Needed by
    expect(texts).toContain("Needed by");
    expect(texts).toContain("Workflows");
    expect(texts).toContain("dependencyUpdates");
    expect(texts).toContain("Repositories");
    expect(texts).toContain("jive-sh/jive-abstract-organization");
    expect(texts).toContain("jive-sh/jive-connector-github");
    expect(texts.filter((text) => text === "Needed by")).toHaveLength(1);

    // Packages is pre-checked (has neededBy), Organizations is unchecked (empty neededBy)
    expect(app.page()).toMatch(/checkbox \{[^}]*"aria-label":"Packages"[^}]*"checked":true/);
    expect(app.page()).toMatch(/checkbox \{[^}]*"aria-label":"Organizations"[^}]*"checked":false/);

    // Continue -> completes sign-in -> stays on "‹ npm / New" breadcrumb -> passkey-provider auto-completes ✓ -> Step 5 of 6 active!
    await app.press("Continue");
    const afterSignIn = app.texts();
    const breadcrumb = afterSignIn.slice(0, afterSignIn.indexOf("Step 5 of 6"));
    expect(breadcrumb).not.toContain("‹ Connectors");
    expect(breadcrumb).toContain("‹ npm");
    expect(breadcrumb).toContain("New");
    expect(breadcrumb).not.toContain("account.ozyman42");
    expect(breadcrumb).not.toContain("Edit");
    expect(afterSignIn).toContain("Step 5 of 6");
    expect(afterSignIn).toContain("Signed in at npmjs.com");
    expect(afterSignIn).toContain("account.ozyman42");
    expect(afterSignIn).toContain("Jive passkey provider enabled");
    expect(afterSignIn).toContain("Add passkey in npm 2FA settings");
    expect(app.pressable()).toContain("Open npm 2FA settings");
    expect(app.pressable()).toContain("Finish later");

    // Tapping Open npm 2FA settings opens URL and advances to Step 6 of 6 (Verify passkey)
    await app.press("Open npm 2FA settings");
    expect(opened).toContain("org.mozilla.firefox: https://www.npmjs.com/settings/ozyman42/tfa");
    const verifyTexts = app.texts();
    const verifyBreadcrumb = verifyTexts.slice(0, verifyTexts.indexOf("Step 6 of 6"));
    expect(verifyBreadcrumb).not.toContain("‹ Connectors");
    expect(verifyBreadcrumb).toContain("‹ npm");
    expect(verifyBreadcrumb).toContain("New");
    expect(verifyBreadcrumb).not.toContain("account.ozyman42");
    expect(verifyTexts).toContain("Step 6 of 6");
    expect(app.pressable()).toContain("I've added the key");

    // Finishing verification navigates to View (‹ npm / account.ozyman42)
    servers.reply("connectors:completeSetupStep", async () => {
      listed([
        {
          ...NPM_CONNECTOR,
          connections: [
            {
              connectionId: "npm:1",
              canonicalId: "account.ozyman42",
              method: "account",
              accountName: "ozyman42",
              resources: ABSENT,
              enabled: [NPM_PACKAGES],
              status: { _tag: "Connected" },
              setup: [{ ...NPM_PASSKEY_SETUP, completedAt: 1 }],
              flatSteps: NPM_FLAT_STEPS,
            },
          ],
        },
      ]);
      return { status: "completed" };
    });
    await app.press("I've added the key");
    expect(app.texts()).not.toContain("‹ Connectors");
    expect(app.texts()).toContain("‹ npm");
    expect(app.texts()).toContain("account.ozyman42");
    expect(app.pressable()).toContain("Back to npm");
    expect(app.pressable()).not.toContain("Back to Connectors");
    expect(app.pressable()).toContain("Edit");
    expect(app.pressable()).not.toContain("Finish setup");
    await app.close();
  });

  test("multi-option connector starts at Step 1, updates remaining steps when switching option, and runs automated SSH flat step", async () => {
    listed([GITHUB_CONNECTOR]);
    servers.answer("connectors:request", { warning: "Can read and write repositories." });
    servers.reply("connectors:startSignIn", async () => {
      listed([
        {
          ...GITHUB_CONNECTOR,
          connections: [
            {
              connectionId: "github:1",
              canonicalId: "personal.ozyman42",
              method: "personal",
              accountName: "ozyman42",
              resources: ABSENT,
              enabled: [GITHUB_REPOS],
              status: { _tag: "SetupIncomplete", missing: ["sshKey"] },
              setup: [SSH_SETUP],
              flatSteps: GITHUB_PERSONAL_FLAT_STEPS,
            },
          ],
        },
      ]);
      return { status: "completed", step: { kind: "done", connectionId: "github:1" } };
    });

    const app = await openConnectors();
    await app.press("Open GitHub, Not connected");
    await app.press("Connect");

    // Step 1 of 5 with Personal account selected by default
    const step1Texts = app.texts();
    const step1Breadcrumb = step1Texts.slice(0, step1Texts.indexOf("Step 1 of 5"));
    expect(step1Breadcrumb).not.toContain("‹ Connectors");
    expect(step1Breadcrumb).toContain("‹ GitHub");
    expect(step1Breadcrumb).toContain("New");
    expect(step1Texts).toContain("Step 1 of 5");
    expect(app.texts()).toContain("Choose connection type");
    expect(app.texts()).toContain("Set up SSH keys (1-click)");

    // Switch to Jive GitHub App -> remaining steps dynamically update to 4 steps with inputs & no SSH
    await app.press("Jive GitHub App");
    expect(app.texts()).toContain("Step 1 of 4");
    expect(app.texts()).toContain("Configure GitHub App");
    expect(app.texts()).not.toContain("Set up SSH keys (1-click)");

    // Switch back to Personal account -> back to 5 steps
    await app.press("Personal account");
    expect(app.texts()).toContain("Step 1 of 5");
    await app.press("Continue");

    // Step 2 of 5 (Permissions) -> Repositories has Workflows subsection only (Repositories subsection omitted)
    expect(app.texts()).toContain("Step 2 of 5");
    expect(app.texts()).toContain("Workflows");
    expect(app.texts()).toContain("release");
    expect(app.texts().filter((text) => text === "Repositories")).toHaveLength(1);

    // Continue -> completes sign-in -> stays on ‹ GitHub / New -> Step 5 of 5 (SSH key automated + manual fallback)
    await app.press("Continue");
    const step5Texts = app.texts();
    const step5Breadcrumb = step5Texts.slice(0, step5Texts.indexOf("Step 5 of 5"));
    expect(step5Breadcrumb).not.toContain("‹ Connectors");
    expect(step5Breadcrumb).toContain("‹ GitHub");
    expect(step5Breadcrumb).toContain("New");
    expect(step5Breadcrumb).not.toContain("personal.ozyman42");
    expect(step5Texts).toContain("Step 5 of 5");
    expect(app.pressable()).toContain("Set up SSH keys automatically");
    expect(app.pressable()).toContain("Add manually instead ▾");

    // Finish later navigates to View (‹ GitHub / personal.ozyman42)
    await app.press("Finish later");
    expect(app.texts()).not.toContain("‹ Connectors");
    expect(app.texts()).toContain("‹ GitHub");
    expect(app.texts()).toContain("personal.ozyman42");
    expect(app.texts()).toContain("⚠ Setup incomplete (4 of 5)");
    expect(app.pressable()).toContain("Finish setup");
    expect(app.pressable()).not.toContain("Edit");
    await app.close();
  });
});

describe("read-only View screen and canonical Edit / Finish setup routing", () => {
  test("incomplete setup shows Finish setup beside Setup incomplete pill with no Edit button, opening <canonicalId> / Edit at first open step", async () => {
    installNativePasskeyProvider(true);
    listed([
      {
        ...NPM_CONNECTOR,
        connections: [
          {
            connectionId: "npm:1",
            canonicalId: "account.ozyman42",
            method: "account",
            accountName: "ozyman42",
            resources: ABSENT,
            enabled: [NPM_PACKAGES],
            usedBy: ["dependencyUpdates"],
            status: { _tag: "SetupIncomplete", missing: ["passkey"] },
            setup: [NPM_PASSKEY_SETUP],
            flatSteps: NPM_FLAT_STEPS,
          },
        ],
      },
    ]);

    const app = await openConnectors();
    await app.press("Open npm account.ozyman42, Setup incomplete");

    const texts = app.texts();
    expect(texts).not.toContain("‹ Connectors");
    expect(texts).toContain("‹ npm");
    expect(texts).toContain("account.ozyman42");
    expect(app.pressable()).toContain("Back to npm");
    expect(app.pressable()).not.toContain("Back to Connectors");
    expect(texts).toContain("⚠ Setup incomplete (3 of 6)");
    expect(texts).toContain("Finish setup");
    expect(texts).toContain("Used by");
    expect(texts).toContain("dependencyUpdates");
    // Finish setup appears right next to the Setup incomplete pill, before Connection type
    expect(texts.indexOf("⚠ Setup incomplete (3 of 6)")).toBeLessThan(texts.indexOf("Finish setup"));
    expect(texts.indexOf("Finish setup")).toBeLessThan(texts.indexOf("Connection type:"));
    // NO redundant Edit button on incomplete View!
    expect(app.pressable()).not.toContain("Edit");
    expect(app.pressable()).toContain("Finish setup");
    expect(app.pressable()).toContain("Disconnect npm");

    // Tapping Finish setup navigates to ‹ npm / account.ozyman42 / Edit focused directly at Step 5 of 6!
    await app.press("Finish setup");
    const editTexts = app.texts();
    const editBreadcrumb = editTexts.slice(0, editTexts.indexOf("Step 5 of 6"));
    expect(editBreadcrumb).not.toContain("‹ Connectors");
    expect(editBreadcrumb).toContain("‹ npm");
    expect(editBreadcrumb).toContain("account.ozyman42");
    expect(editBreadcrumb).toContain("Edit");
    expect(app.pressable()).toContain("Back to npm");
    expect(app.pressable()).toContain("Back to account.ozyman42");
    expect(app.pressable()).not.toContain("Back to Connectors");
    expect(editTexts).toContain("Step 5 of 6");
    expect(editTexts).toContain("Add passkey in npm 2FA settings");
    expect(app.pressable()).toContain("Edit Permissions");
    expect(app.pressable()).toContain("Back to view");

    // Account segment in breadcrumb returns to Account view
    await app.press("Back to account.ozyman42");
    expect(app.pressable()).toContain("Finish setup");
    expect(app.pressable()).not.toContain("Edit");

    // Back to view returns to View screen, then ‹ npm returns to connector detail and ‹ Connectors returns to list
    await app.press("Finish setup");
    await app.press("Back to view");
    expect(app.pressable()).toContain("Finish setup");
    expect(app.pressable()).not.toContain("Edit");
    await app.press("Back to npm");
    expect(app.texts()).toContain("‹ Connectors");
    expect(app.pressable()).toContain("+ Add connection");
    await app.press("Back to Connectors");
    expect(app.pressable()).toContain("Open npm");
    await app.close();
  });

  test("complete setup shows Edit button and NO Finish setup button", async () => {
    listed([
      {
        ...NPM_CONNECTOR,
        connections: [
          {
            connectionId: "npm:1",
            canonicalId: "account.ozyman42",
            method: "account",
            accountName: "ozyman42",
            resources: ABSENT,
            enabled: [NPM_PACKAGES],
            usedBy: ["dependencyUpdates"],
            status: { _tag: "Connected" },
            setup: [{ ...NPM_PASSKEY_SETUP, completedAt: 1 }],
            flatSteps: NPM_FLAT_STEPS,
          },
        ],
      },
    ]);

    const app = await openConnectors();
    await app.press("Open npm account.ozyman42, Connected");
    expect(app.texts()).not.toContain("‹ Connectors");
    expect(app.texts()).toContain("‹ npm");
    expect(app.texts()).toContain("account.ozyman42");
    expect(app.pressable()).toContain("Edit");
    expect(app.pressable()).not.toContain("Finish setup");
    expect(app.texts().some((text) => text.includes("Setup incomplete"))).toBe(false);
    expect(app.texts()).toContain("Used by");
    expect(app.pressable()).toContain("Disconnect npm");

    await app.press("Edit");
    expect(app.texts()).not.toContain("‹ Connectors");
    expect(app.texts()).toContain("‹ npm");
    expect(app.texts()).toContain("account.ozyman42");
    expect(app.texts()).toContain("Edit");
    await app.press("Back to account.ozyman42");
    expect(app.pressable()).toContain("Edit");
    await app.press("Back to npm");
    expect(app.texts()).toContain("‹ Connectors");
    expect(app.pressable()).toContain("+ Add connection");
    await app.close();
  });

  test("backward compatibility: older server without flatSteps, permissionCapabilities, neededBy, or canonicalId works gracefully", async () => {
    listed([
      {
        mount: "forge",
        system: "forge",
        name: "Forge",
        connectHosts: ["app"],
        connect: { inputs: [], steps: [{ kind: "device-code" }, { kind: "done" }] },
        resourceTypes: ["repository"],
        resourcePermissions: [
          {
            provider: "git-host",
            resourceType: "repository",
            label: "Repositories",
            description: "Read and write repositories",
            permissions: ["read", "write"],
            neededFor: ["Organization repo"],
          },
        ],
        connections: [
          {
            connectionId: "forge:1",
            accountName: "legacy-bot",
            resources: ABSENT,
            enabled: [{ provider: "git-host", resourceType: "repository" }],
            status: { _tag: "SetupIncomplete", missing: ["sshKey"] },
            setup: [{ ...SSH_SETUP, canAutomate: false }],
          },
        ],
      },
    ]);

    const app = await openConnectors();
    await app.press("Open Forge legacy-bot, Setup incomplete");
    expect(app.texts()).toContain("legacy-bot");
    expect(app.texts()).toContain("⚠ Setup incomplete (4 of 5)");
    expect(app.pressable()).toContain("Finish setup");
    expect(app.pressable()).not.toContain("Edit");

    await app.press("Finish setup");
    expect(app.texts()).toContain("Step 5 of 5");
    expect(app.texts()).toContain("Add SSH keys");
    expect(app.pressable()).toContain("Verify SSH keys");

    // Reopen Permissions step to verify fallback Needed by bullets
    await app.press("Edit Permissions");
    expect(app.texts()).toContain("Needed by");
    expect(app.texts()).toContain("Organization repo");
    await app.close();
  });

  test("web passkey-provider step blocks when 0 devices are ready and auto-completes when a device becomes ready", async () => {
    servers.answer("sessions:passkeyProviders", []);
    listed([
      {
        ...NPM_CONNECTOR,
        connections: [
          {
            connectionId: "npm:1",
            canonicalId: "account.ozyman42",
            method: "account",
            accountName: "ozyman42",
            resources: ABSENT,
            enabled: [NPM_PACKAGES],
            status: { _tag: "SetupIncomplete", missing: ["passkey"] },
            setup: [NPM_PASSKEY_SETUP],
            flatSteps: NPM_FLAT_STEPS,
          },
        ],
      },
    ]);

    const app = await openConnectors();
    platform.OS = "web";
    await app.press("Open npm account.ozyman42, Setup incomplete");
    // View screen does not query passkeyProviders until entering Finish setup
    expect(servers.asked.some(({ name }) => name === "sessions:passkeyProviders")).toBe(false);

    await app.press("Finish setup");
    expect(app.texts()).toContain("Step 4 of 6");
    expect(app.texts()).toContain("Enable Jive as passkey provider");
    expect(app.texts()).toContain("Required first");
    expect(app.pressable()).not.toContain("Open npm 2FA settings");

    servers.answer("sessions:passkeyProviders", [
      { sessionId: "s1", name: "Pixel 9", osName: "Android", thisDevice: false, thisSession: false, passkeyProviderEnabled: true },
    ]);
    await app.settle();
    // Auto-completes Step 4 and advances directly to Step 5!
    expect(app.texts()).toContain("Step 5 of 6");
    expect(app.texts()).toContain("Passkey provider ready on Pixel 9");
    expect(app.texts()).toContain("Add passkey in npm 2FA settings");
    await app.close();
  });
});
