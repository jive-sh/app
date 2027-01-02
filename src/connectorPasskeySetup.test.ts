import { describe, expect, test } from "bun:test";
import { Option } from "effect";
import { readFileSync } from "node:fs";
import {
  completePasskeySetupOnClient,
  completeSetupStepRef,
  decodeAccountSetup,
  firefoxStepView,
  getAndroidInstallUrl,
  getPasskeySetupUrl,
  getReadyDeviceName,
  interpretPasskeyVerifyReply,
  markPasskeyVerifiedRef,
  passkeyPageLaunchError,
  passkeyPageUnavailableError,
  passkeyProviderStepView,
  passkeySetupView,
  passkeyStepText,
  resolvePasskeyProviderGate,
  SetupCompletion,
  webProvidersOf,
  type CompleteSetupStepResult,
  type MarkPasskeyVerifiedResult,
  type PasskeySetup,
} from "./connectorPasskeySetup";
import { ConvexError, getFunctionName } from "./convex/functions";
import { LiveRead } from "./convex/liveRead";
import { OutsidePageBrowser } from "./inAppBrowser/interface";
import { ABSENT } from "./testDoubles/absent";

const PENDING: PasskeySetup = {
  _tag: "OrganizationPasskey",
  completion: SetupCompletion.MarkVerified(),
  rpId: "example.com",
  maybeSetupUrl: Option.some("https://example.com/settings/alice/tfa"),
  instructions: "Click Add Security Key and choose Jive (acme)",
  signerConfigured: true,
  verified: false,
};

describe("the address a setup step opens", () => {
  test.each([
    { rpId: "www.npmjs.com", address: "https://www.npmjs.com/settings/jive-bot/tfa", opens: "https://www.npmjs.com/settings/jive-bot/tfa" },
    { rpId: "WWW.NPMJS.COM", address: "https://www.npmjs.com/settings/jive-bot/tfa?tab=keys", opens: "https://www.npmjs.com/settings/jive-bot/tfa?tab=keys" },
    { rpId: "github.com", address: "https://github.com:443/settings/security#passkeys", opens: "https://github.com/settings/security#passkeys" },
  ])("is a clean https address on the step's own site: $address", ({ rpId, address, opens }) => {
    expect(getPasskeySetupUrl({ rpId, maybeSetupUrl: Option.some(address) })).toEqual(Option.some(opens));
  });

  test("is none when the server sends none", () => {
    expect(getPasskeySetupUrl({ rpId: "example.com", maybeSetupUrl: Option.none() })).toEqual(Option.none());
  });

  test.each([
    { name: "empty URL", rpId: "example.com", address: "" },
    { name: "leading whitespace", rpId: "example.com", address: " https://example.com/tfa" },
    { name: "control character at the end", rpId: "example.com", address: "https://example.com/tfa\n" },
    { name: "control character inside", rpId: "example.com", address: "https://example.com/\ttfa" },
    { name: "delete character", rpId: "example.com", address: `https://example.com/${String.fromCharCode(127)}tfa` },
    { name: "http scheme", rpId: "example.com", address: "http://example.com/tfa" },
    { name: "javascript scheme", rpId: "example.com", address: "javascript:alert(1)" },
    { name: "data scheme", rpId: "example.com", address: "data:text/html,hi" },
    { name: "different host", rpId: "example.com", address: "https://evil.com/tfa" },
    { name: "suffix spoof host", rpId: "example.com", address: "https://example.com.evil.com/tfa" },
    { name: "subdomain mismatch", rpId: "www.npmjs.com", address: "https://sub.www.npmjs.com/tfa" },
    { name: "apex when rpId has www", rpId: "www.npmjs.com", address: "https://npmjs.com/tfa" },
    { name: "non-default port", rpId: "example.com", address: "https://example.com:8443/tfa" },
    { name: "embedded username", rpId: "example.com", address: "https://user@example.com/tfa" },
    { name: "embedded credentials", rpId: "example.com", address: "https://user:pass@example.com/tfa" },
    { name: "invalid URL syntax", rpId: "example.com", address: "not-a-url" },
    { name: "empty rpId", rpId: "", address: "https://example.com/tfa" },
    { name: "single-label rpId", rpId: "localhost", address: "https://localhost/tfa" },
    { name: "path in rpId", rpId: "example.com/tfa", address: "https://example.com/tfa" },
    { name: "port in rpId", rpId: "example.com:443", address: "https://example.com/tfa" },
  ])("is never $name", ({ rpId, address }) => {
    expect(getPasskeySetupUrl({ rpId, maybeSetupUrl: Option.some(address) })).toEqual(Option.none());
  });
});

describe("an account's setup", () => {
  const step = {
    _tag: "OrganizationPasskey",
    step: "passkey",
    rpId: "www.npmjs.com",
    instructions: "Add the key",
    url: "https://www.npmjs.com/settings/bot/tfa",
    signerConfigured: true,
  };
  const older = {
    rpId: "example.com",
    tfaSetupUrl: "https://example.com/settings/alice/tfa",
    instructions: "Click Add Security Key and choose Jive (acme)",
    signerConfigured: true,
    verified: false,
    verifiedAt: ABSENT,
  };
  const none = { maybeSetup: Option.none(), maybePasskeySetup: Option.none() };

  test("is each step the server sends, done or not, completed by its name", () => {
    const { url: _, ...withoutUrl } = step;
    expect(decodeAccountSetup({ ...none, maybeSetup: Option.some([step, { ...withoutUrl, step: "second", completedAt: 1_700_000_000_000 }]) })).toEqual([
      {
        _tag: "OrganizationPasskey",
        completion: SetupCompletion.CompleteStep({ step: "passkey" }),
        rpId: "www.npmjs.com",
        maybeSetupUrl: Option.some(step.url),
        instructions: "Add the key",
        signerConfigured: true,
        verified: false,
      },
      {
        _tag: "OrganizationPasskey",
        completion: SetupCompletion.CompleteStep({ step: "second" }),
        rpId: "www.npmjs.com",
        maybeSetupUrl: Option.none(),
        instructions: "Add the key",
        signerConfigured: true,
        verified: true,
      },
    ]);
  });

  test("takes an address or a time that is none for none, and leaves the step to do", () => {
    expect(decodeAccountSetup({ ...none, maybeSetup: Option.some([{ ...step, url: ABSENT, completedAt: ABSENT }]) })).toMatchObject([
      { maybeSetupUrl: Option.none(), verified: false },
    ]);
  });

  test("is the steps rather than the older field beside them, without a kind of step it doesn't know", () => {
    expect(decodeAccountSetup({ maybeSetup: Option.some([{ ...step, _tag: "Something newer" }, step]), maybePasskeySetup: Option.some(older) })).toHaveLength(
      1,
    );
    expect(decodeAccountSetup({ maybeSetup: Option.some([]), maybePasskeySetup: Option.some(older) })).toEqual([]);
  });

  test("is an older server's one passkeySetup, to do or done", () => {
    expect(decodeAccountSetup({ ...none, maybePasskeySetup: Option.some(older) })).toEqual([PENDING]);
    expect(
      decodeAccountSetup({ ...none, maybePasskeySetup: Option.some({ ...older, tfaSetupUrl: ABSENT, verified: true, verifiedAt: 1_700_000_000_000 }) }),
    ).toEqual([{ ...PENDING, maybeSetupUrl: Option.none(), verified: true }]);
  });

  test.each([
    { name: "nothing", given: none },
    { name: "JSON's null", given: { ...none, maybePasskeySetup: Option.some(ABSENT) } },
    { name: "a text", given: { ...none, maybePasskeySetup: Option.some("invalid") } },
    { name: "half of it", given: { ...none, maybePasskeySetup: Option.some({ rpId: "example.com" }) } },
  ])("is none from $name", ({ given }) => {
    expect(decodeAccountSetup(given)).toEqual([]);
  });
});

describe("a person who says that the key is added", () => {
  const recording = ({ completed, marked }: { readonly completed: CompleteSetupStepResult; readonly marked: MarkPasskeyVerifiedResult }) => {
    const calls: Array<{ readonly name: string; readonly args: unknown }> = [];
    return {
      calls,
      client: {
        action: async (reference: typeof completeSetupStepRef, args: unknown) => {
          calls.push({ name: getFunctionName(reference), args });
          return completed;
        },
        mutation: async (reference: typeof markPasskeyVerifiedRef, args: unknown) => {
          calls.push({ name: getFunctionName(reference), args });
          return marked;
        },
      },
    };
  };
  const refused = { status: "refused", reason: "No passkey found for www.npmjs.com yet. Add a security key first." } as const;
  const completed = { status: "completed" } as const;

  test("has the server check a step, and returns its answer", async () => {
    const { calls, client } = recording({ completed, marked: refused });
    expect(await completePasskeySetupOnClient(client, { connectionId: "npm:conn-1", completion: SetupCompletion.CompleteStep({ step: "passkey" }) })).toEqual(
      completed,
    );
    expect(calls).toEqual([{ name: "connectors:completeSetupStep", args: { connectionId: "npm:conn-1", step: "passkey" } }]);
  });

  test("calls markPasskeyVerified on an older server, and keeps why it refused", async () => {
    const { calls, client } = recording({ completed, marked: refused });
    expect(await completePasskeySetupOnClient(client, { connectionId: "npm:conn-1", completion: SetupCompletion.MarkVerified() })).toEqual(refused);
    expect(calls).toEqual([{ name: "connectors:markPasskeyVerified", args: { connectionId: "npm:conn-1" } }]);
  });

  test("is right only when the server says so", () => {
    expect(interpretPasskeyVerifyReply(completed)).toEqual({ verified: true });
    expect(interpretPasskeyVerifyReply({ status: "verified", connectionId: "npm:conn-1", account: "jive-bot", passkeyId: "pk_1", verifiedAt: 123 })).toEqual({
      verified: true,
    });
    expect(interpretPasskeyVerifyReply({ status: "refused", reason: "No passkey found for example.com yet." })).toEqual({
      verified: false,
      error:
        "Couldn’t verify the passkey. No passkey found for example.com yet. Add the passkey in the 2FA settings above, then tap “I've added the key” again.",
    });
    expect(interpretPasskeyVerifyReply({ status: "refused", reason: "   " })).toEqual({
      verified: false,
      error:
        "Couldn’t verify the passkey. This organization’s server didn’t find a registered passkey for this account yet. Add the passkey in the 2FA settings above, then tap “I've added the key” again.",
    });
  });
});

/** iOS and the website, which open the 2FA page with no browser to set up first. */
const NO_FIREFOX = { kind: "not-needed" } as const;
/** A step with nothing to press. */
const PLAIN = { title: "Enable Jive as a passkey provider", maybeSettingsLabel: Option.none(), showRecheck: false, maybeConfirmLabel: Option.none() } as const;
const ENABLED = { ...PLAIN, ready: true, verified: true, checking: false, statusLabel: "✓ Enabled" } as const;
const MANUAL_CONFIRMED = { ...PLAIN, ready: true, verified: false, checking: false, statusLabel: "Confirmed manually" } as const;
const REQUIRED = { ...PLAIN, ready: false, verified: false, checking: false, statusLabel: "Required first", maybeSummary: Option.none() } as const;

describe("the setup card", () => {
  const GITHUB = {
    ...PENDING,
    rpId: "github.com",
    maybeSetupUrl: Option.some("https://github.com/settings/security"),
    instructions: "Click Add passkey and choose Jive (acme)",
  };
  const CARD = {
    maybeFirefoxStep: Option.none(),
    maybeSetupUrl: Option.some("https://github.com/settings/security"),
    openLabel: "Open GitHub 2FA settings",
    maybeInstructions: Option.some("Click Add passkey and choose Jive (acme)"),
    maybeCrossDeviceHint: Option.none(),
    maybeSignerWarning: Option.none(),
    confirmLabel: "I've added the key",
  } as const;

  test("says on its row what the passkey is for, and that it is registered once it is", () => {
    const account = { organizationName: "studio", connectorName: "Registry", maybeAccountName: Option.some("bot") };
    expect(passkeyStepText(account)).toEqual({
      name: "Add the passkey",
      purpose: "Lets studio pass Registry’s security key checks as bot.",
      doneDetail: "Passkey registered. Automated 2FA ready",
    });
    expect(passkeyStepText({ ...account, maybeAccountName: Option.none() }).purpose).toContain("as this account.");
  });

  test("keeps its actions locked until the provider is enabled", () => {
    expect(
      passkeySetupView({
        connectorName: "GitHub",
        passkeySetup: GITHUB,
        providerGate: { kind: "disabled", platform: "android", canOpenSettings: true },
        firefoxGate: NO_FIREFOX,
      }),
    ).toEqual({
      ...CARD,
      actionsUnlocked: false,
      prerequisite: {
        ...REQUIRED,
        maybeDetail: Option.some("Turn on Jive under Passwords, passkeys & accounts, then return here."),
        maybeSettingsLabel: Option.some("Open Passkey Settings"),
        showRecheck: true,
      },
    });
    expect(passkeySetupView({ connectorName: "GitHub", passkeySetup: GITHUB, providerGate: { kind: "enabled" }, firefoxGate: NO_FIREFOX })).toEqual({
      ...CARD,
      actionsUnlocked: true,
      prerequisite: { ...ENABLED, maybeDetail: Option.none(), maybeSummary: Option.some("Verified on this device") },
    });
    expect(
      passkeySetupView({
        connectorName: "GitHub",
        passkeySetup: GITHUB,
        providerGate: { kind: "web-ready", maybeDeviceName: Option.some("Pocket phone") },
        firefoxGate: NO_FIREFOX,
      }),
    ).toEqual({
      ...CARD,
      actionsUnlocked: true,
      prerequisite: {
        ...ENABLED,
        maybeDetail: Option.some("Passkey provider ready on Pocket phone"),
        maybeSummary: Option.some("Passkey provider ready on Pocket phone"),
      },
      maybeCrossDeviceHint: Option.some("Pick Jive on Pocket phone, or choose “Use a phone or tablet” and scan the QR code from a computer."),
    });
  });

  test("has no link to another site, and says when no signer is configured", () => {
    expect(
      passkeySetupView({
        connectorName: "  ",
        passkeySetup: { ...PENDING, maybeSetupUrl: Option.some("https://evil.com/phish"), signerConfigured: false },
        providerGate: { kind: "enabled" },
        firefoxGate: NO_FIREFOX,
      }),
    ).toMatchObject({
      maybeSetupUrl: Option.none(),
      actionsUnlocked: true,
      openLabel: "Open 2FA settings",
      maybeInstructions: Option.some("Click Add Security Key and choose Jive (acme)"),
      maybeSignerWarning: Option.some("Passkey signer isn’t configured on this organization’s server yet."),
    });
  });

  test("on Android, keeps its actions locked until Firefox is ready too", () => {
    const android = { connectorName: "GitHub", passkeySetup: GITHUB, providerGate: { kind: "enabled" } } as const;
    for (const firefoxGate of [
      { kind: "checking" },
      { kind: "checked", browser: OutsidePageBrowser.FirefoxMissing() },
      { kind: "checked", browser: OutsidePageBrowser.FirefoxTooOld({ version: "142.0", minimumMajorVersion: 143 }) },
      { kind: "checked", browser: OutsidePageBrowser.FirefoxTurnedOff() },
      { kind: "checked", browser: OutsidePageBrowser.FirefoxUnchecked() },
    ] as const) {
      expect(passkeySetupView({ ...android, firefoxGate })).toMatchObject({ actionsUnlocked: false, maybeFirefoxStep: firefoxStepView(firefoxGate) });
    }
    const ready = { kind: "checked", browser: OutsidePageBrowser.Ready() } as const;
    expect(passkeySetupView({ ...android, firefoxGate: ready })).toEqual({
      ...CARD,
      actionsUnlocked: true,
      maybeFirefoxStep: firefoxStepView(ready),
      prerequisite: { ...ENABLED, maybeDetail: Option.none(), maybeSummary: Option.some("Verified on this device") },
    });
    expect(passkeySetupView({ ...android, providerGate: { kind: "disabled", platform: "android", canOpenSettings: true }, firefoxGate: ready })).toMatchObject({
      actionsUnlocked: false,
    });
  });

  test("names no connector in its code, and nothing is for the extension only", () => {
    const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
    expect(read("./pages/ConnectorPasskeySetup.tsx").toLowerCase()).not.toContain("npm");
    expect(read("./connectorPasskeySetup.ts").toLowerCase()).not.toContain("npm");
    expect(read("./pages/AddConnector.tsx")).not.toContain("Extension only");
  });
});

describe("Android's Firefox step", () => {
  const maybeStoreLabel = Option.some("Open Play Store" as const);

  test("isn't there where the 2FA page opens without Firefox", () => {
    expect(firefoxStepView(NO_FIREFOX)).toEqual(Option.none());
  });

  test("waits for the phone's answer", () => {
    expect(firefoxStepView({ kind: "checking" })).toEqual(
      Option.some({
        title: "Install Firefox",
        ready: false,
        checking: true,
        statusLabel: "Checking…",
        maybeDetail: Option.none(),
        maybeStoreLabel: Option.none(),
      }),
    );
  });

  test.each([
    {
      name: "missing",
      browser: OutsidePageBrowser.FirefoxMissing(),
      title: "Install Firefox",
      maybeDetail: Option.none(),
    },
    {
      name: "too old",
      browser: OutsidePageBrowser.FirefoxTooOld({ version: "142.0", minimumMajorVersion: 143 }),
      title: "Update Firefox",
      maybeDetail: Option.some("Installed 142.0 · Needs 143+"),
    },
    {
      name: "unnumbered",
      browser: OutsidePageBrowser.FirefoxTooOld({ version: "Nightly", minimumMajorVersion: 143 }),
      title: "Update Firefox",
      maybeDetail: Option.some("Installed Nightly · Needs 143+"),
    },
    {
      name: "turned off",
      browser: OutsidePageBrowser.FirefoxTurnedOff(),
      title: "Turn on Firefox",
      maybeDetail: Option.none(),
    },
  ])("sends Firefox $name to the Play Store first", ({ browser, title, maybeDetail }) => {
    expect(firefoxStepView({ kind: "checked", browser })).toEqual(
      Option.some({ title, ready: false, checking: false, statusLabel: "Required first", maybeDetail, maybeStoreLabel }),
    );
  });

  test("says that it couldn't check, never that Firefox is missing, and sends it to the Play Store too", () => {
    expect(firefoxStepView({ kind: "checked", browser: OutsidePageBrowser.FirefoxUnchecked() })).toEqual(
      Option.some({
        title: "Check Firefox",
        ready: false,
        checking: false,
        statusLabel: "Couldn’t check",
        maybeDetail: Option.some("Couldn’t check whether Firefox is installed on this device. Open Play Store to install or update Firefox, then return here."),
        maybeStoreLabel,
      }),
    );
  });

  test("is done once Firefox is ready", () => {
    expect(firefoxStepView({ kind: "checked", browser: OutsidePageBrowser.Ready() })).toEqual(
      Option.some({
        title: "Install Firefox",
        ready: true,
        checking: false,
        statusLabel: "✓ Installed",
        maybeDetail: Option.none(),
        maybeStoreLabel: Option.none(),
      }),
    );
  });
});

describe("the step before", () => {
  const PHONE = {
    platform: "android",
    canCheckProviderStatus: true,
    canOpenProviderSettings: true,
    manuallyConfirmed: false,
    webProviders: { status: "loading" },
  } as const;
  const WEB = { platform: "web", canCheckProviderStatus: false, canOpenProviderSettings: false, status: "unavailable", manuallyConfirmed: false } as const;
  const stepOf = (gate: Parameters<typeof resolvePasskeyProviderGate>[0]) => passkeyProviderStepView(resolvePasskeyProviderGate(gate));

  test("can't be confirmed by hand on a phone that says the provider is off", () => {
    expect(resolvePasskeyProviderGate({ ...PHONE, status: "disabled", manuallyConfirmed: true })).toEqual({
      kind: "disabled",
      platform: "android",
      canOpenSettings: true,
    });
    for (const { platform, says } of [
      { platform: "android", says: "Turn on Jive under Passwords, passkeys & accounts, then return here." },
      {
        platform: "ios",
        says: "Turn on Jive under Settings › General › AutoFill & Passwords (on iOS 17, Settings › Passwords › Password Options), then return here.",
      },
      { platform: "macos", says: "Turn on Jive under System Settings › General › AutoFill & Passwords, then return here." },
      { platform: "other", says: "Turn on Jive under Passwords & Passkeys settings, then return here." },
    ] as const) {
      expect(stepOf({ ...PHONE, platform, status: "disabled", manuallyConfirmed: true })).toEqual({
        ...REQUIRED,
        maybeDetail: Option.some(says),
        maybeSettingsLabel: Option.some("Open Passkey Settings"),
        showRecheck: true,
      });
    }
  });

  test("waits for the phone's answer, and is done once the provider is on", () => {
    expect(stepOf({ ...PHONE, status: "checking" })).toMatchObject({ ready: false, verified: false, checking: true, statusLabel: "Checking…" });
    expect(stepOf({ ...PHONE, status: "enabled" })).toMatchObject({
      ready: true,
      verified: true,
      checking: false,
      statusLabel: "✓ Enabled",
      maybeSummary: Option.some("Verified on this device"),
    });
  });

  test("waits on the website for the account's devices, whatever the person says", () => {
    const loading = resolvePasskeyProviderGate({ ...WEB, manuallyConfirmed: true, webProviders: { status: "loading" } });
    expect(loading).toEqual({ kind: "checking", scope: "account" });
    expect(passkeyProviderStepView(loading)).toEqual({
      ...PLAIN,
      ready: false,
      verified: false,
      checking: true,
      statusLabel: "Checking…",
      maybeDetail: Option.some("Checking whether Jive is enabled as a passkey provider on your devices…"),
      maybeSummary: Option.none(),
    });
    const blocked = resolvePasskeyProviderGate({ ...WEB, manuallyConfirmed: true, webProviders: { status: "live", devices: [] } });
    expect(blocked).toEqual({ kind: "web-blocked" });
    expect(passkeyProviderStepView(blocked)).toEqual({
      ...REQUIRED,
      maybeDetail: Option.some(
        "Install and open the Jive app on a signed-in device, then enable Jive as a passkey provider in its system settings. This step unlocks automatically once enabled.",
      ),
    });
  });

  test("is done on the website once a device is ready, with its name if it has one", () => {
    const named = resolvePasskeyProviderGate({ ...WEB, webProviders: { status: "live", devices: [{ name: "Pocket phone", osName: "Android" }] } });
    expect(named).toEqual({ kind: "web-ready", maybeDeviceName: Option.some("Pocket phone") });
    expect(passkeyProviderStepView(named)).toEqual({
      ...ENABLED,
      maybeDetail: Option.some("Passkey provider ready on Pocket phone"),
      maybeSummary: Option.some("Passkey provider ready on Pocket phone"),
    });
    const unnamed = resolvePasskeyProviderGate({ ...WEB, webProviders: { status: "live", devices: [{}] } });
    expect(unnamed).toEqual({ kind: "web-ready", maybeDeviceName: Option.none() });
    expect(passkeyProviderStepView(unnamed)).toMatchObject({
      ready: true,
      verified: true,
      statusLabel: "✓ Enabled",
      maybeDetail: Option.some("Passkey provider ready on your device"),
      maybeSummary: Option.some("Passkey provider ready on your device"),
    });
  });

  test("distinguishes manual confirmation from OS-verified enablement where nothing else can tell", () => {
    const unknown = { ...WEB, webProviders: { status: "unavailable" } } as const;
    expect(stepOf(unknown)).toEqual({
      ...REQUIRED,
      maybeDetail: Option.some("Make sure the Jive app is installed and enabled as a passkey provider on your device."),
      maybeConfirmLabel: Option.some("I've enabled it"),
    });
    expect(stepOf({ ...unknown, manuallyConfirmed: true })).toEqual({
      ...MANUAL_CONFIRMED,
      maybeDetail: Option.some("Confirmed manually (device status unavailable)"),
      maybeSummary: Option.some("Confirmed manually (device status unavailable)"),
    });
    expect(stepOf({ ...PHONE, canCheckProviderStatus: false, status: "unavailable" })).toMatchObject({
      ready: false,
      verified: false,
      maybeSettingsLabel: Option.some("Open Settings"),
      maybeConfirmLabel: Option.some("I've enabled it"),
      maybeSummary: Option.none(),
    });
    expect(stepOf({ ...PHONE, canCheckProviderStatus: false, status: "unavailable", manuallyConfirmed: true })).toEqual({
      ...MANUAL_CONFIRMED,
      maybeDetail: Option.some("Confirmed manually (not verified on this device)"),
      maybeSummary: Option.some("Confirmed manually (not verified on this device)"),
    });
    expect(stepOf({ ...PHONE, status: "unavailable", manuallyConfirmed: true })).toEqual({
      ...MANUAL_CONFIRMED,
      maybeDetail: Option.some("Confirmed manually (not verified on this device)"),
      maybeSummary: Option.some("Confirmed manually (not verified on this device)"),
    });
    const tooOld = stepOf({ ...PHONE, status: "unsupported-os" });
    expect(tooOld).toMatchObject({ ready: false, verified: false, maybeSettingsLabel: Option.none(), maybeConfirmLabel: Option.some("I've enabled it") });
    expect(Option.getOrThrow(tooOld.maybeDetail)).toContain("Android 14+");
    expect(stepOf({ ...PHONE, status: "unsupported-os", manuallyConfirmed: true })).toEqual({
      ...MANUAL_CONFIRMED,
      maybeDetail: Option.some("Confirmed on another device (not verified here)"),
      maybeSummary: Option.some("Confirmed on another device (not verified here)"),
    });
  });

  test("knows the account's devices from the server, and takes an ended session for no answer", () => {
    expect(webProvidersOf(LiveRead.Loading())).toEqual({ status: "loading" });
    expect(webProvidersOf(LiveRead.Live({ data: [] }))).toEqual({ status: "live", devices: [] });
    expect(webProvidersOf(LiveRead.Saved({ data: [] }))).toEqual({ status: "live", devices: [] });
    expect(webProvidersOf(LiveRead.Failed({ error: new ConvexError("The session token opens no live session. Sign in again.") }))).toEqual({
      status: "loading",
    });
    expect(webProvidersOf(LiveRead.Failed({ error: new Error("Could not find public function") }))).toEqual({ status: "unavailable" });
  });

  test("calls a device by its name, or else by its system's", () => {
    expect(getReadyDeviceName([{ name: "  Pocket phone  ", osName: "Android" }])).toEqual(Option.some("Pocket phone"));
    expect(getReadyDeviceName([{ name: "   ", osName: "Android" }])).toEqual(Option.some("Android"));
    expect(getReadyDeviceName([{}, { name: "Desk phone" }])).toEqual(Option.some("Desk phone"));
    expect(getReadyDeviceName([{ osName: "Android" }, { name: "Desk phone" }])).toEqual(Option.some("Android"));
    expect(getReadyDeviceName([{}])).toEqual(Option.none());
    expect(getReadyDeviceName([])).toEqual(Option.none());
  });
});

describe("2FA page launch recovery copy", () => {
  test("returns none when the browser is ready", () => {
    expect(passkeyPageUnavailableError({ connectorName: "Registry", browser: OutsidePageBrowser.Ready() })).toEqual(Option.none());
  });

  test.each([
    {
      name: "Firefox missing",
      connectorName: "Registry",
      browser: OutsidePageBrowser.FirefoxMissing(),
      expected:
        "Couldn’t open Registry 2FA settings. Firefox isn’t installed on this device, and Jive needs Firefox to show your passkeys on Android. Install Firefox from Play Store, return here, and try again.",
    },
    {
      name: "Firefox turned off",
      connectorName: "Registry",
      browser: OutsidePageBrowser.FirefoxTurnedOff(),
      expected:
        "Couldn’t open Registry 2FA settings. Firefox is turned off on this device, so Android couldn’t open the 2FA page in it. Enable Firefox in Play Store or your device’s Apps settings, return here, and try again.",
    },
    {
      name: "Firefox too old",
      connectorName: "Registry",
      browser: OutsidePageBrowser.FirefoxTooOld({ version: "142.0", minimumMajorVersion: 143 }),
      expected:
        "Couldn’t open Registry 2FA settings. Firefox 142.0 is too old to show Jive’s passkeys (needs 143+). Update Firefox from Play Store, return here, and try again.",
    },
    {
      name: "Firefox unchecked",
      connectorName: "   ",
      browser: OutsidePageBrowser.FirefoxUnchecked(),
      expected:
        "Couldn’t open 2FA settings. Couldn’t check whether Firefox is installed and ready on this device. Open Play Store to install or update Firefox, return here, and try again.",
    },
  ])("explains how to recover when $name at launch", ({ connectorName, browser, expected }) => {
    expect(passkeyPageUnavailableError({ connectorName, browser })).toEqual(Option.some(expected));
  });

  test("gives platform-appropriate recovery instructions when launching the page throws", () => {
    expect(passkeyPageLaunchError({ connectorName: "Registry", platform: "android", needsFirefox: true })).toBe(
      "Couldn’t open Registry 2FA settings. Your device couldn’t open the 2FA page in Firefox. Make sure Firefox is installed and enabled, then try again.",
    );
    const iosError = passkeyPageLaunchError({ connectorName: "Registry", platform: "ios", needsFirefox: false });
    expect(iosError).toBe(
      "Couldn’t open Registry 2FA settings. Safari couldn’t open the 2FA page on this device. Check that Safari isn’t restricted in Screen Time settings, then try again.",
    );
    expect(iosError.toLowerCase()).not.toContain("firefox");
    const macError = passkeyPageLaunchError({ connectorName: " ", platform: "macos", needsFirefox: false });
    expect(macError).toBe("Couldn’t open 2FA settings. Your device couldn’t open the 2FA page in a browser. Check your browser settings and try again.");
    expect(macError.toLowerCase()).not.toContain("firefox");
  });
});

test("the Android app installs only from a clean https address", () => {
  expect(getAndroidInstallUrl("https://expo.dev/artifacts/eas/abc123.apk")).toEqual(Option.some("https://expo.dev/artifacts/eas/abc123.apk"));
  for (const address of ["http://expo.dev/app.apk", "javascript:alert(1)", "https://user:pass@expo.dev/app.apk", " https://expo.dev/app.apk", "", ABSENT, 7]) {
    expect(getAndroidInstallUrl(address)).toEqual(Option.none());
  }
});
