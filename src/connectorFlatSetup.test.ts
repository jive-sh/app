import { describe, expect, test } from "bun:test";
import { Option } from "effect";
import {
  accountCanonicalLabel,
  accountIdLabel,
  accountNameLabel,
  accountSetupSummary,
  applyCompletedSetupSteps,
  computeFlatStepperState,
  decodeFlatSteps,
  decodeSetupStepPreviews,
  resolveFlatSteps,
  synthesizeFlatSteps,
  type FlatSetupAccountShape,
  type FlatSetupOptionShape,
  type FlatSetupStepDescriptor,
} from "./connectorFlatSetup";
import { SetupCompletion, type PasskeySetup } from "./connectorPasskeySetup";
import type { SshKeySetup } from "./connectorSshKeySetup";

const PASSKEY: PasskeySetup = {
  _tag: "OrganizationPasskey",
  completion: SetupCompletion.CompleteStep({ step: "passkey" }),
  rpId: "www.npmjs.com",
  maybeSetupUrl: Option.some("https://www.npmjs.com/settings/ozyman42/tfa"),
  instructions: "Click Add Security Key and choose Jive (jive-sh)",
  signerConfigured: true,
  verified: false,
};

const SSH_KEY: SshKeySetup = {
  _tag: "OrganizationSshKey",
  step: "sshKey",
  keyTitle: "Jive - jive-sh",
  maybeSetupUrl: Option.some("https://github.com/settings/ssh/new"),
  instructions: "Add the SSH key twice.",
  maybeSshPublicKey: Option.some("ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAITest jive.sh"),
  canAutomate: true,
  verified: false,
};

const OPTION_DEVICE: FlatSetupOptionShape = {
  inputs: [],
  steps: [{ kind: "device-code" }, { kind: "done" }],
  maybeSignInHost: Option.some("github.com"),
  maybeDeviceCodeHasUserCode: Option.some(true),
  setupSteps: [{ _tag: "OrganizationSshKey", step: "sshKey", canAutomate: true }],
  maybeFlatSteps: Option.none(),
};

const OPTION_NO_CODE: FlatSetupOptionShape = {
  inputs: [],
  steps: [{ kind: "device-code" }, { kind: "done" }],
  maybeSignInHost: Option.some("npmjs.com"),
  maybeDeviceCodeHasUserCode: Option.some(false),
  setupSteps: [{ _tag: "OrganizationPasskey", step: "passkey", maybeRpId: Option.some("www.npmjs.com") }],
  maybeFlatSteps: Option.none(),
};

const OPTION_APP_WITH_INPUTS: FlatSetupOptionShape = {
  inputs: [{ name: "organization" }],
  steps: [{ kind: "oauth-pkce" }, { kind: "done" }],
  maybeSignInHost: Option.some("github.com"),
  maybeDeviceCodeHasUserCode: Option.none(),
  setupSteps: [],
  maybeFlatSteps: Option.none(),
};

const makeAccount = (overrides: Readonly<Record<string, unknown>> = {}): FlatSetupAccountShape => ({
  connectionId: "conn:1",
  maybeMethod: Option.none(),
  maybeCanonicalId: Option.none(),
  maybeAccountName: Option.some("ozyman42"),
  status: "Connected",
  setup: [],
  maybeFlatSteps: Option.none(),
  ...overrides,
});

describe("decodeFlatSteps and decodeSetupStepPreviews", () => {
  test("decodes all known flat step kinds and ignores unknown future kinds", () => {
    const maybeDecoded = decodeFlatSteps([
      { id: "type", kind: "connection-type", title: "Choose connection type", doneTitle: "Connection type" },
      { id: "perms", kind: "permissions", title: "Choose permissions", doneTitle: "Permissions" },
      { id: "inputs", kind: "inputs", title: "Configure", doneTitle: "Configured" },
      { id: "code", kind: "sign-in-code", title: "Copy code", doneTitle: "Code copied" },
      { id: "approve", kind: "sign-in-approve", title: "Approve", doneTitle: "Approved" },
      { id: "direct", kind: "sign-in-direct", title: "Sign in", doneTitle: "Signed in" },
      { id: "pk-provider", kind: "passkey-provider", title: "Enable provider", doneTitle: "Provider enabled", setupStep: "passkey", rpId: "www.npmjs.com" },
      { id: "pk-register", kind: "passkey-register", title: "Add passkey", doneTitle: "Passkey added", description: "Tap Add Security Key" },
      { id: "pk-verify", kind: "passkey-verify", title: "Verify passkey", doneTitle: "Passkey verified" },
      { id: "ssh", kind: "ssh-key", title: "Set up SSH keys (1-click)", doneTitle: "SSH keys verified", setupStep: "sshKey", canAutomate: true },
      { id: "future", kind: "future-step-kind", title: "Future", doneTitle: "Done" },
    ]);
    expect(Option.isSome(maybeDecoded)).toBe(true);
    if (Option.isSome(maybeDecoded)) {
      expect(maybeDecoded.value.map(({ kind }) => kind)).toEqual([
        "connection-type",
        "permissions",
        "inputs",
        "sign-in-code",
        "sign-in-approve",
        "sign-in-direct",
        "passkey-provider",
        "passkey-register",
        "passkey-verify",
        "ssh-key",
      ]);
      expect(Option.flatMap(Option.fromUndefinedOr(maybeDecoded.value[6]), ({ maybeRpId }) => maybeRpId)).toEqual(Option.some("www.npmjs.com"));
      expect(Option.flatMap(Option.fromUndefinedOr(maybeDecoded.value[7]), ({ maybeDescription }) => maybeDescription)).toEqual(
        Option.some("Tap Add Security Key"),
      );
      expect(Option.flatMap(Option.fromUndefinedOr(maybeDecoded.value[9]), ({ maybeCanAutomate }) => maybeCanAutomate)).toEqual(Option.some(true));
    }
    expect(decodeFlatSteps([{ id: "future", kind: "unknown", title: "x", doneTitle: "y" }])).toEqual(Option.none());
    expect(decodeFlatSteps([])).toEqual(Option.none());
  });

  test("decodes setup step previews and ignores unknown tags", () => {
    expect(
      decodeSetupStepPreviews([
        { _tag: "OrganizationPasskey", step: "passkey", rpId: "www.npmjs.com" },
        { _tag: "OrganizationSshKey", step: "sshKey", canAutomate: true },
        { _tag: "SomethingNew", step: "future" },
      ]),
    ).toEqual([
      { _tag: "OrganizationPasskey", step: "passkey", maybeRpId: Option.some("www.npmjs.com") },
      { _tag: "OrganizationSshKey", step: "sshKey", canAutomate: true },
    ]);
  });
});

describe("accountCanonicalLabel", () => {
  test("prefers canonicalId, falls back to accountName, then connectionId", () => {
    expect(
      accountCanonicalLabel({
        connectionId: "npm:1",
        maybeCanonicalId: Option.some("account.ozyman42"),
        maybeAccountName: Option.some("ozyman42"),
      }),
    ).toBe("account.ozyman42");
    expect(
      accountCanonicalLabel({
        connectionId: "npm:1",
        maybeCanonicalId: Option.some("   "),
        maybeAccountName: Option.some("ozyman42"),
      }),
    ).toBe("ozyman42");
    expect(
      accountCanonicalLabel({
        connectionId: "npm:1",
        maybeCanonicalId: Option.none(),
        maybeAccountName: Option.none(),
      }),
    ).toBe("npm:1");
  });
});

describe("accountNameLabel and accountIdLabel", () => {
  const maybeId = Option.some("account.ozyman42");
  test.each([
    { title: "a different name", maybeCanonicalId: maybeId, maybeAccountName: Option.some(" ozyman42 "), name: "ozyman42", id: "account.ozyman42" },
    { title: "a name equal to the ID", maybeCanonicalId: maybeId, maybeAccountName: maybeId, name: "account.ozyman42", id: "account.ozyman42" },
    { title: "no name", maybeCanonicalId: maybeId, maybeAccountName: Option.none(), name: "account.ozyman42", id: "account.ozyman42" },
    { title: "a blank name", maybeCanonicalId: maybeId, maybeAccountName: Option.some("   "), name: "account.ozyman42", id: "account.ozyman42" },
    { title: "neither", maybeCanonicalId: Option.none(), maybeAccountName: Option.none(), name: "npm:1", id: "npm:1" },
  ])("read $title", ({ maybeCanonicalId, maybeAccountName, name, id }) => {
    const account = makeAccount({ connectionId: "npm:1", maybeCanonicalId, maybeAccountName });
    expect(accountNameLabel(account)).toBe(name);
    expect(accountIdLabel(account)).toBe(id);
  });
});

describe("synthesizeFlatSteps and resolveFlatSteps", () => {
  test("synthesizes flat steps with device-code user code and automated SSH key", () => {
    const steps = synthesizeFlatSteps({
      connectorName: "GitHub",
      selectsResources: true,
      maybeOption: Option.some(OPTION_DEVICE),
      maybeAccount: Option.none(),
    });
    expect(steps.map(({ kind, title }) => [kind, title])).toEqual([
      ["connection-type", "Choose connection type"],
      ["permissions", "Choose permissions"],
      ["sign-in-code", "Copy sign-in code"],
      ["sign-in-approve", "Approve at github.com"],
      ["ssh-key", "Set up SSH keys (1-click)"],
    ]);
  });

  test("synthesizes 6 flat steps for device-code without user code and passkey setup", () => {
    const steps = synthesizeFlatSteps({
      connectorName: "npm",
      selectsResources: true,
      maybeOption: Option.some(OPTION_NO_CODE),
      maybeAccount: Option.none(),
    });
    expect(steps.map(({ kind }) => kind)).toEqual([
      "connection-type",
      "permissions",
      "sign-in-approve",
      "passkey-provider",
      "passkey-register",
      "passkey-verify",
    ]);
  });

  test("synthesizes inputs step and omits permissions when connector has no resource permissions", () => {
    const steps = synthesizeFlatSteps({
      connectorName: "GitHub",
      selectsResources: false,
      maybeOption: Option.some(OPTION_APP_WITH_INPUTS),
      maybeAccount: Option.none(),
    });
    expect(steps.map(({ kind }) => kind)).toEqual(["connection-type", "inputs", "sign-in-approve"]);
  });

  test("prefers server flatSteps and guarantees connection-type is Step 1", () => {
    const serverSteps: ReadonlyArray<FlatSetupStepDescriptor> = [
      {
        id: "permissions",
        kind: "permissions",
        title: "Choose permissions",
        doneTitle: "Permissions",
        maybeDescription: Option.none(),
        maybeSetupStep: Option.none(),
        maybeRpId: Option.none(),
        maybeCanAutomate: Option.none(),
      },
      {
        id: "direct",
        kind: "sign-in-direct",
        title: "Connect API key",
        doneTitle: "Connected",
        maybeDescription: Option.none(),
        maybeSetupStep: Option.none(),
        maybeRpId: Option.none(),
        maybeCanAutomate: Option.none(),
      },
    ];
    const resolved = resolveFlatSteps({
      connectorName: "Maple",
      selectsResources: true,
      maybeOption: Option.some({ ...OPTION_APP_WITH_INPUTS, inputs: [], maybeFlatSteps: Option.some(serverSteps) }),
      maybeAccount: Option.none(),
    });
    expect(resolved.map(({ kind }) => kind)).toEqual(["connection-type", "permissions", "sign-in-direct"]);
  });
});

describe("accountSetupSummary", () => {
  test("counts completed and remaining flat steps for incomplete setup", () => {
    const account = makeAccount({
      status: "SetupIncomplete",
      setup: [SSH_KEY],
    });
    const summary = accountSetupSummary({
      connectorName: "GitHub",
      selectsResources: true,
      maybeOption: Option.some(OPTION_DEVICE),
      account,
    });
    expect(summary.isIncomplete).toBe(true);
    expect(summary.completedCount).toBe(4);
    expect(summary.totalCount).toBe(5);
    expect(summary.progressLabel).toBe("Setup incomplete (4 of 5)");
    expect(summary.remainingSteps.map(({ kind }) => kind)).toEqual(["ssh-key"]);
  });

  test("reports complete when all steps are verified", () => {
    const account = makeAccount({
      status: "Connected",
      setup: [{ ...PASSKEY, verified: true }],
    });
    const summary = accountSetupSummary({
      connectorName: "npm",
      selectsResources: true,
      maybeOption: Option.some(OPTION_NO_CODE),
      account,
    });
    expect(summary.isIncomplete).toBe(false);
    expect(summary.completedCount).toBe(6);
    expect(summary.totalCount).toBe(6);
    expect(summary.remainingSteps).toEqual([]);
  });
});

describe("computeFlatStepperState", () => {
  const npmSteps = synthesizeFlatSteps({
    connectorName: "npm",
    selectsResources: true,
    maybeOption: Option.some(OPTION_NO_CODE),
    maybeAccount: Option.none(),
  });

  test("pre-completes Step 1 for 1-option connector and focuses Step 2", () => {
    const state = computeFlatStepperState({
      steps: npmSteps,
      connectionTypeLocked: true,
      connectionTypeConfirmed: true,
      permissionsConfirmed: false,
      inputsConfirmed: false,
      signInCodeCopied: false,
      signedIn: false,
      maybeActiveAccount: Option.none(),
      passkeyProviderReady: false,
      openedRegisterStepIds: new Set(),
      locallyCompletedStepIds: new Set(),
      maybeEditedStepId: Option.none(),
    });
    expect(state.currentStepNumber).toBe(2);
    expect(state.totalSteps).toBe(6);
    expect(state.entries.map(({ state: visual }) => visual)).toEqual(["done", "current", "todo", "todo", "todo", "todo"]);
  });

  test("auto-completes passkey-provider when ready and advances to passkey-register", () => {
    const account = makeAccount({ status: "SetupIncomplete", setup: [PASSKEY] });
    const state = computeFlatStepperState({
      steps: npmSteps,
      connectionTypeLocked: true,
      connectionTypeConfirmed: true,
      permissionsConfirmed: true,
      inputsConfirmed: true,
      signInCodeCopied: true,
      signedIn: true,
      maybeActiveAccount: Option.some(account),
      passkeyProviderReady: true,
      openedRegisterStepIds: new Set(),
      locallyCompletedStepIds: new Set(),
      maybeEditedStepId: Option.none(),
    });
    expect(state.currentStepNumber).toBe(5);
    expect(state.entries.map(({ state: visual }) => visual)).toEqual(["done", "done", "done", "done", "current", "todo"]);
  });

  test("auto-completes all passkey steps when completedAt / verified is set", () => {
    const account = makeAccount({ status: "Connected", setup: [{ ...PASSKEY, verified: true }] });
    const state = computeFlatStepperState({
      steps: npmSteps,
      connectionTypeLocked: true,
      connectionTypeConfirmed: true,
      permissionsConfirmed: true,
      inputsConfirmed: true,
      signInCodeCopied: true,
      signedIn: true,
      maybeActiveAccount: Option.some(account),
      passkeyProviderReady: false,
      openedRegisterStepIds: new Set(),
      locallyCompletedStepIds: new Set(),
      maybeEditedStepId: Option.none(),
    });
    expect(state.allDone).toBe(true);
    expect(state.entries.every(({ state: visual }) => visual === "done")).toBe(true);
  });

  test("reopens a completed editable step when maybeEditedStepId is set", () => {
    const account = makeAccount({ status: "SetupIncomplete", setup: [PASSKEY] });
    const state = computeFlatStepperState({
      steps: npmSteps,
      connectionTypeLocked: true,
      connectionTypeConfirmed: true,
      permissionsConfirmed: true,
      inputsConfirmed: true,
      signInCodeCopied: true,
      signedIn: true,
      maybeActiveAccount: Option.some(account),
      passkeyProviderReady: true,
      openedRegisterStepIds: new Set(),
      locallyCompletedStepIds: new Set(),
      maybeEditedStepId: Option.some("permissions"),
    });
    expect(state.currentStepNumber).toBe(2);
    expect(Option.map(state.maybeActiveStep, ({ kind }) => kind)).toEqual(Option.some("permissions"));
  });

  test("applyCompletedSetupSteps optimistically marks confirmed steps verified and transitions SetupIncomplete to Connected", () => {
    const incomplete = makeAccount({ status: "SetupIncomplete", setup: [SSH_KEY] });
    const updated = applyCompletedSetupSteps(incomplete, new Set(["sshKey"]));
    expect(updated.status).toBe("Connected");
    expect(updated.setup.every(({ verified }) => verified)).toBe(true);

    const unknownStep = makeAccount({ status: "SetupIncomplete", setup: [] });
    expect(applyCompletedSetupSteps(unknownStep, new Set(["sshKey"])).status).toBe("SetupIncomplete");
  });
});
