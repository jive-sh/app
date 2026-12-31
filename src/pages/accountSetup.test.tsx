import { beforeEach, describe, expect, test } from "bun:test";
import { holds } from "../appUpdate/holds";
import { ABSENT } from "../testDoubles/absent";
import { openApp, platform, resetApp, servers, type DrawnApp } from "../testDoubles/drawnApp";

/** The Setup section of an account's page: the same rows for every connector and every kind of step. */

const CONNECT = { inputs: [], steps: [{ kind: "device-code" }, { kind: "done" }] };
const REPOSITORIES = { provider: "git-host", resourceType: "repository", label: "Repositories", description: "Its repositories", permissions: ["read"] };
const SSH_KEY = {
  _tag: "OrganizationSshKey",
  step: "sshKey",
  keyTitle: "Jive - studio",
  instructions: "Add the key twice.",
  url: "https://forge.example.org/keys/new",
  sshPublicKey: "ssh-ed25519 AAAAMadeUp jive.sh",
};
const PASSKEY = {
  _tag: "OrganizationPasskey",
  step: "passkey",
  rpId: "forge.example.org",
  instructions: "Click Add Security Key and choose Jive (studio)",
  url: "https://forge.example.org/tfa",
  signerConfigured: true,
};
const done = (step: object) => ({ ...step, completedAt: 1 });
const INCOMPLETE = { _tag: "SetupIncomplete", missing: ["sshKey"] };
const EXPIRED = { _tag: "SignInExpired" };

const SIGN_IN = "Sign in to Forge, Done. Lets studio use Forge as octocat.";
const SIGN_IN_AGAIN = "Sign in to Forge, To do. The sign-in expired, so studio can’t use Forge as octocat.";
const KEY = "Lets studio connect over SSH and sign commits as octocat.";
const KEY_TO_DO = `Add the SSH key, To do. ${KEY}`;
const KEY_DONE = `Add the SSH key, Done. ${KEY}`;
const PASSKEY_TO_DO = "Add the passkey, To do. Lets studio pass Forge’s security key checks as octocat.";
const VERIFY = "Verify SSH keys";
const PILL = "⚠ Setup incomplete";

/** What the organization's server lists: one connector with one account. */
const listed = (account: object, connector: object = {}, more: object = {}) =>
  servers.answer("connectors:groups", {
    canConnect: true,
    ...more,
    categories: [
      {
        kind: "git-host",
        name: "Git host",
        connectors: [
          {
            mount: "forge",
            system: "forge",
            name: "Forge",
            connectHosts: ["app"],
            connect: CONNECT,
            resourceTypes: ["repository"],
            resourcePermissions: [REPOSITORIES],
            connections: [{ connectionId: "forge:one", accountName: "octocat", resources: ABSENT, enabled: [REPOSITORIES], ...account }],
            ...connector,
          },
        ],
      },
    ],
  });

beforeEach(async () => {
  await resetApp();
  servers.answer("organizations:list", [{ name: "studio", codeRepositories: [], convexServer: { hosting: "managed", url: "https://studio.convex.cloud" } }]);
  servers.answer("organizations:requiredResources", []);
  servers.answer("packageIndex:list", []);
});

/** Opens the account on a phone, or as the website draws it from there on. */
const openAccount = async (status: string, OS = "android"): Promise<DrawnApp> => {
  const app = await openApp();
  await app.press("Organizations");
  platform.OS = OS;
  await app.press(`Open Forge octocat, ${status}`);
  return app;
};
/** The section's rows, by their names. */
const rows = (app: DrawnApp) => app.pressable().filter((name) => /, (Done|To do)\. /.test(name));
/** How often a text is on the page. */
const times = (app: DrawnApp, text: string) => app.texts().filter((shown) => shown === text).length;

describe("an account with a step to do", () => {
  test("starts with Setup: how far it is, each step by name, and the first unfinished one open", async () => {
    listed({ status: INCOMPLETE, setup: [SSH_KEY] });
    const app = await openAccount("Setup incomplete");
    const texts = app.texts();
    expect(texts).toContain("1 of 2 steps done");
    expect(rows(app)).toEqual([SIGN_IN, KEY_TO_DO]);
    expect(texts).toContain("Done ▾");
    expect(texts).toContain("To do ▴");
    expect(app.pressable()).toContain(VERIFY);
    // Once, and in the section rather than on the row of the connection type.
    expect(times(app, PILL)).toBe(1);
    const order = ["Setup", PILL, "1 of 2 steps done", "Sign in to Forge", "Add the SSH key", "Connection type:"].map((text) => texts.indexOf(text));
    expect(order).toEqual(order.toSorted((one, other) => one - other));
    expect(order).not.toContain(-1);
    await app.close();
  });

  test("opens and closes each step on its own", async () => {
    listed({ status: INCOMPLETE, setup: [SSH_KEY] });
    const app = await openAccount("Setup incomplete");
    await app.press(SIGN_IN);
    expect(app.texts()).toContain("Signed in as octocat");
    expect(app.pressable()).toContain(VERIFY);
    await app.press(KEY_TO_DO);
    expect(app.pressable()).not.toContain(VERIFY);
    expect(app.texts()).toContain("Signed in as octocat");
    await app.press(SIGN_IN);
    expect(app.texts()).not.toContain("Signed in as octocat");
    await app.close();
  });

  test("opens the next step once one is done, and closes the one that is", async () => {
    servers.answer("sessions:passkeyProviders", []);
    servers.reply("connectors:completeSetupStep", async () => ({ status: "completed" }));
    listed({ status: INCOMPLETE, setup: [SSH_KEY, PASSKEY] });
    const app = await openAccount("Setup incomplete", "web");
    expect(rows(app)).toEqual([SIGN_IN, KEY_TO_DO, PASSKEY_TO_DO]);
    // A person's own tap doesn't keep a finished step open.
    await app.press(KEY_TO_DO);
    await app.press(KEY_TO_DO);
    await app.press(VERIFY);
    expect(rows(app)).toEqual([SIGN_IN, KEY_DONE, PASSKEY_TO_DO]);
    expect(app.texts()).toContain("2 of 3 steps done");
    expect(app.pressable()).not.toContain(VERIFY);
    expect(app.texts()).toContain("1. Enable Jive as a passkey provider");
    await app.close();
  });

  test("runs a step's checks only while it is open", async () => {
    servers.answer("sessions:passkeyProviders", []);
    const devicesAsked = () => servers.asked.filter(({ name }) => name === "sessions:passkeyProviders").length;
    listed({ status: INCOMPLETE, setup: [SSH_KEY, PASSKEY] });
    const app = await openAccount("Setup incomplete", "web");
    expect(devicesAsked()).toBe(0);
    await app.press(PASSKEY_TO_DO);
    expect(devicesAsked()).toBeGreaterThan(0);
    expect(app.texts()).toContain("Required first");
    await app.close();
  });

  test("isn't finished by a step this app doesn't know, and says so", async () => {
    listed({ status: INCOMPLETE, setup: [done(SSH_KEY), { _tag: "SomethingNewer", step: "newer" }] });
    const app = await openAccount("Setup incomplete");
    expect(rows(app)).toEqual([SIGN_IN, KEY_DONE]);
    expect(times(app, PILL)).toBe(1);
    expect(app.texts()).toContain("This version of Jive can’t show every step. Update Jive to finish setup.");
    expect(app.pressable()).not.toContain("Setup complete");
    await app.close();
  });
});

describe("a step being verified", () => {
  test("says why it failed, also after its row was closed and opened, and can be tried again", async () => {
    servers.reply("connectors:completeSetupStep", async () => ({ status: "refused", reason: "The Signing Key is missing." }));
    listed({ status: INCOMPLETE, setup: [SSH_KEY] });
    const app = await openAccount("Setup incomplete");
    await app.press(VERIFY);
    const problem =
      "Couldn’t verify the SSH keys. The Signing Key is missing. Add the key as both an Authentication Key and a Signing Key, then tap “Verify SSH keys” again.";
    expect(app.texts()).toContain(problem);
    expect(app.texts()).toContain("1 of 2 steps done");
    await app.press(KEY_TO_DO);
    expect(app.texts()).not.toContain(problem);
    await app.press(KEY_TO_DO);
    expect(app.texts()).toContain(problem);
    servers.reply("connectors:completeSetupStep", async () => ({ status: "completed" }));
    await app.press(VERIFY);
    expect(app.pressable()).toContain("Setup complete");
    await app.close();
  });

  test("goes on while its row is closed, holding an update back until it is answered", async () => {
    const answers: Array<() => void> = [];
    servers.reply(
      "connectors:completeSetupStep",
      () =>
        new Promise((resolve) => {
          answers.push(() => resolve({ status: "completed" }));
        }),
    );
    listed({ status: INCOMPLETE, setup: [SSH_KEY] });
    const app = await openAccount("Setup incomplete");
    expect(holds.held()).toBe(false);
    await app.press(VERIFY);
    expect(app.texts()).toContain("Checking…");
    await app.press(KEY_TO_DO);
    expect(app.texts()).not.toContain("Checking…");
    expect(holds.held()).toBe(true);
    await app.press(KEY_TO_DO);
    expect(app.texts()).toContain("Checking…");
    for (const answer of answers) answer();
    await app.settle();
    expect(app.pressable()).toContain("Setup complete");
    expect(holds.held()).toBe(false);
    expect(servers.callsOf("connectors:completeSetupStep")).toHaveLength(1);
    await app.close();
  });
});

test("an account with every step done has one line, which opens on a tap", async () => {
  listed({ status: { _tag: "Connected" }, setup: [done(SSH_KEY), done(PASSKEY)] });
  const app = await openAccount("Connected");
  expect(app.texts()).toContain("✓ Setup complete");
  expect(rows(app)).toEqual([]);
  expect(times(app, PILL)).toBe(0);
  await app.press("Setup complete");
  expect(rows(app)).toEqual([SIGN_IN, KEY_DONE, PASSKEY_TO_DO.replace("To do", "Done")]);
  await app.press(KEY_DONE);
  expect(app.texts()).toContain("SSH key verified. Authentication and signing ready");
  await app.press("Setup complete");
  expect(rows(app)).toEqual([]);
  await app.close();
});

describe("an account whose sign-in expired", () => {
  test.each([
    { name: "with permissions to choose", connector: {}, says: "Tap “Edit”, then “Save & reconnect”." },
    { name: "without any to choose", connector: { resourcePermissions: [] }, says: "Tap “Edit”, then “Save & reconnect”." },
    {
      name: "that was connected elsewhere",
      connector: { connectHosts: ["extension"] },
      says: "Sign in again where this account was connected.",
    },
  ])("has signing in to do first, and is told how: $name", async ({ connector, says }) => {
    listed({ status: EXPIRED, setup: [done(SSH_KEY)] }, connector);
    const app = await openAccount("Sign-in expired");
    expect(rows(app)).toEqual([SIGN_IN_AGAIN, KEY_DONE]);
    expect(app.texts()).toContain("1 of 2 steps done");
    expect(app.texts()).toContain(says);
    // Still on the row of the connection type.
    expect(times(app, "⚠ Sign-in expired")).toBe(1);
    expect(times(app, PILL)).toBe(1);
    await app.close();
  });

  test("shows the approval steps after the owner edits the account", async () => {
    servers.reply("connectors:startSignIn", async () => ({
      status: "waiting",
      requestId: "r1",
      step: { kind: "device-code", verificationUrl: "https://example.com/device", userCode: "ABCD-1234", expiresAt: Date.now() + 60_000, pollAfterMs: 60_000 },
    }));
    listed({ status: EXPIRED, setup: [SSH_KEY] }, { resourcePermissions: [] });
    const app = await openAccount("Sign-in expired");
    await app.press("Edit");
    expect(app.texts()).toContain("⚠ Sign-in expired");
    expect(app.texts()).not.toContain("Setup");
    await app.press("Save & reconnect");
    expect(app.texts()).toContain("Approve in Forge");
    await app.close();
  });

  test("has no Setup without setup steps", async () => {
    listed({ status: EXPIRED, setup: [] });
    const app = await openAccount("Sign-in expired");
    expect(app.texts()).not.toContain("Setup");
    expect(times(app, "⚠ Sign-in expired")).toBe(1);
    await app.close();
  });
});

describe("a member who isn't an owner", () => {
  test("sees the same steps, and that an owner does the unfinished ones", async () => {
    listed({ status: INCOMPLETE, setup: [SSH_KEY, PASSKEY] }, {}, { canConnect: false });
    const app = await openAccount("Setup incomplete");
    expect(rows(app)).toEqual([SIGN_IN, KEY_TO_DO, PASSKEY_TO_DO]);
    expect(times(app, "An owner of studio does this step.")).toBe(1);
    expect(app.pressable()).not.toContain(VERIFY);
    await app.press(PASSKEY_TO_DO);
    expect(times(app, "An owner of studio does this step.")).toBe(2);
    await app.close();
  });

  test("isn't told to sign in again", async () => {
    listed({ status: EXPIRED, setup: [done(SSH_KEY)] }, {}, { canConnect: false });
    const app = await openAccount("Sign-in expired");
    expect(rows(app)).toEqual([SIGN_IN_AGAIN, KEY_DONE]);
    expect(app.texts()).toContain("An owner of studio does this step.");
    expect(app.texts().some((text) => text.includes("Save & reconnect"))).toBe(false);
    await app.close();
  });
});

test("an account without setup steps has no Setup section", async () => {
  listed({ status: { _tag: "Connected" }, setup: [] });
  const app = await openAccount("Connected");
  expect(app.texts()).not.toContain("Setup");
  expect(app.pressable()).not.toContain("Setup complete");
  expect(app.texts()).toContain("Connection type:");
  await app.close();
});
