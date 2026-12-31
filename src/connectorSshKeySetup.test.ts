import { describe, expect, test } from "bun:test";
import { Option } from "effect";
import { decodeAccountSetup } from "./connectorPasskeySetup";
import {
  decodeSshKeySetupStep,
  getSshKeySetupUrl,
  interpretSshKeyAutomationRefusal,
  interpretSshKeyVerifyReply,
  readSshKeyAutomationReply,
  sshKeySetupView,
  sshKeyStepText,
  type SshKeySetup,
} from "./connectorSshKeySetup";
import { Problem } from "./problem";

const KEY = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIMadeUpKeyForTestsOnlyNobodyHoldsItsSecret00 jive.sh";
const URL = "https://github.com/settings/ssh/new";
const STEP: SshKeySetup = {
  _tag: "OrganizationSshKey",
  step: "sshKey",
  keyTitle: "Jive - studio",
  instructions: 'Add studio\'s SSH public key twice — Authentication Key and Signing Key — titled "Jive - studio".',
  maybeSetupUrl: Option.some(URL),
  maybeSshPublicKey: Option.some(KEY),
  canAutomate: false,
  verified: false,
};

describe("getSshKeySetupUrl", () => {
  test("accepts clean https URLs and rejects unsafe schemes, ports, credentials, and control characters", () => {
    expect(getSshKeySetupUrl(Option.some(URL))).toEqual(Option.some(URL));
    for (const bad of [
      "http://github.com/settings/ssh/new",
      "https://user:pass@github.com/settings/ssh/new",
      "https://github.com:8443/settings/ssh/new",
      "https://github.com/settings/ssh/new\n",
      " https://github.com/settings/ssh/new ",
      "",
      "not-a-url",
    ]) {
      expect(getSshKeySetupUrl(Option.some(bad))).toEqual(Option.none());
    }
  });
});

describe("decodeSshKeySetupStep and decodeAccountSetup", () => {
  test("offers automation only when the connector explicitly enables it", () => {
    const raw = { _tag: "OrganizationSshKey", step: "sshKey", keyTitle: STEP.keyTitle, instructions: STEP.instructions };
    const enabled = (fields: object) => Option.getOrThrow(decodeSshKeySetupStep({ ...raw, ...fields })).canAutomate;
    expect(enabled({ canAutomate: true })).toBe(true);
    expect(enabled({ canAutomate: false })).toBe(false);
    expect(enabled({})).toBe(false);
    expect(enabled({ canAutomate: "true" })).toBe(false);
  });

  test("decodes OrganizationSshKey steps alongside OrganizationPasskey steps and ignores unknown tags", () => {
    const decoded = decodeAccountSetup({
      maybeSetup: Option.some([
        {
          _tag: "OrganizationSshKey",
          step: "sshKey",
          keyTitle: "Jive - studio",
          instructions: "Add the key twice.",
          url: URL,
          sshPublicKey: KEY,
        },
        {
          _tag: "OrganizationPasskey",
          step: "passkey",
          rpId: "www.npmjs.com",
          instructions: "Add passkey",
          signerConfigured: true,
          completedAt: 1000,
        },
        { _tag: "FutureUnknownStep", step: "future" },
      ]),
      maybePasskeySetup: Option.none(),
    });
    expect(decoded).toEqual([
      {
        _tag: "OrganizationSshKey",
        step: "sshKey",
        keyTitle: "Jive - studio",
        instructions: "Add the key twice.",
        maybeSetupUrl: Option.some(URL),
        maybeSshPublicKey: Option.some(KEY),
        canAutomate: false,
        verified: false,
      },
      expect.objectContaining({ _tag: "OrganizationPasskey", rpId: "www.npmjs.com", verified: true }),
    ]);
  });

  test("marks completed OrganizationSshKey steps as verified and omits blank public keys", () => {
    expect(
      decodeSshKeySetupStep({
        _tag: "OrganizationSshKey",
        step: "sshKey",
        keyTitle: "Jive - studio",
        instructions: "Add key",
        sshPublicKey: "   ",
        completedAt: 12345,
      }),
    ).toEqual(
      Option.some({
        _tag: "OrganizationSshKey",
        step: "sshKey",
        keyTitle: "Jive - studio",
        instructions: "Add key",
        maybeSetupUrl: Option.none(),
        maybeSshPublicKey: Option.none(),
        canAutomate: false,
        verified: true,
      }),
    );
  });
});

describe("readSshKeyAutomationReply", () => {
  const step = {
    kind: "device-code",
    verificationUrl: "https://github.com/login/device",
    userCode: "ABCD-1234",
    expiresAt: 60_000,
    pollAfterMs: 5000,
  } as const;
  const waiting = { status: "waiting", requestId: "approval", step } as const;

  test("reads a device code, completion and refusal from either action", () => {
    expect(readSshKeyAutomationReply(waiting)).toEqual(waiting);
    expect(readSshKeyAutomationReply({ status: "completed" })).toEqual({ status: "completed" });
    expect(readSshKeyAutomationReply({ status: "refused", reason: "denied" })).toEqual({ status: "refused", reason: "denied" });
  });

  test("rejects unsafe approval links before offering to open them", () => {
    for (const verificationUrl of ["http://github.com/login/device", "https://user@github.com", "https://github.com:8443", "javascript:alert(1)"]) {
      expect(() => readSshKeyAutomationReply({ ...waiting, step: { ...step, verificationUrl } })).toThrow(/valid HTTPS address/);
    }
  });

  test("rejects unsupported and incomplete replies without leaking decoding errors", () => {
    for (const raw of [
      { status: "refused" },
      { ...waiting, requestId: "" },
      { ...waiting, step: { ...step, kind: "oauth-pkce" } },
      { ...waiting, step: { ...step, userCode: " " } },
      { ...waiting, step: { ...step, expiresAt: Number.NaN } },
      { ...waiting, step: { ...step, pollAfterMs: -1 } },
    ]) {
      expect(() => readSshKeyAutomationReply(raw)).toThrow(Problem);
    }
  });
});

test("explains how to recover from expired, denied and connector-specific SSH key refusals", () => {
  const message = (reason: string) => interpretSshKeyAutomationRefusal(reason, "Forge");
  expect(message("expired")).toContain("The Forge approval code expired. Start again to get a new code.");
  expect(message("denied")).toContain("Permission wasn’t granted in Forge. Try again and approve the request, or add the keys manually.");
  expect(message("  Choose the connected account.  ")).toContain("Choose the connected account. Try again or add the keys manually.");
  expect(message("  ")).toContain("Forge didn’t approve the request. Try again or add the keys manually.");
});

describe("sshKeySetupView", () => {
  test("says on its row what the key is for, and that it is verified once it is", () => {
    const account = { organizationName: "studio", connectorName: "GitHub", maybeAccountName: Option.some("octocat") };
    expect(sshKeyStepText(account)).toEqual({
      name: "Add the SSH key",
      purpose: "Lets studio connect over SSH and sign commits as octocat.",
      doneDetail: "SSH key verified. Authentication and signing ready",
    });
    expect(sshKeyStepText({ ...account, maybeAccountName: Option.none() }).purpose).toContain("as this account.");
  });

  test("shows the key and where it goes, or that there is no key yet", () => {
    expect(sshKeySetupView({ connectorName: "GitHub", sshKeySetup: STEP })).toEqual({
      keyTitle: "Jive - studio",
      maybeSshPublicKey: Option.some(KEY),
      maybeMissingKeyWarning: Option.none(),
      maybeSetupUrl: Option.some(URL),
      openLabel: "Open GitHub SSH settings",
      maybeInstructions: Option.some(STEP.instructions),
      confirmLabel: "Verify SSH keys",
    });
    const uninitialized = sshKeySetupView({ connectorName: "", sshKeySetup: { ...STEP, maybeSshPublicKey: Option.none() } });
    expect(uninitialized).toMatchObject({
      openLabel: "Open SSH settings",
      maybeSshPublicKey: Option.none(),
      maybeMissingKeyWarning: Option.some(expect.stringContaining("isn’t initialized")),
    });
  });
});

describe("interpretSshKeyVerifyReply", () => {
  test("interprets completed and refused replies with actionable human copy", () => {
    const recovery = "Add the key as both an Authentication Key and a Signing Key, then tap “Verify SSH keys” again.";
    expect(interpretSshKeyVerifyReply({ status: "completed" })).toEqual({ verified: true });
    expect(interpretSshKeyVerifyReply({ status: "refused", reason: "Missing Signing Key on GitHub." })).toEqual({
      verified: false,
      error: `Couldn’t verify the SSH keys. Missing Signing Key on GitHub. ${recovery}`,
    });
    expect(interpretSshKeyVerifyReply({ status: "refused", reason: "  " })).toEqual({
      verified: false,
      error: `Couldn’t verify the SSH keys. The organization’s SSH key wasn’t found as both an Authentication Key and a Signing Key yet. ${recovery}`,
    });
  });
});
