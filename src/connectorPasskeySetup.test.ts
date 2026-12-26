import { describe, expect, test } from "bun:test";
import { getFunctionName } from "./convex/functions";
import {
  decodePasskeySetup,
  interpretPasskeyVerifyReply,
  markPasskeyVerifiedOnClient,
  markPasskeyVerifiedRef,
  passkeyProviderStepView,
  passkeySetupUrl,
  passkeySetupView,
  readyPasskeyDeviceLabel,
  resolvePasskeyProviderGate,
  safeAndroidInstallUrl,
  type MarkPasskeyVerifiedResult,
  type PasskeySetup,
} from "./connectorPasskeySetup";

const unverifiedSetup = (overrides: Partial<PasskeySetup> = {}): PasskeySetup => ({
  rpId: "example.com",
  tfaSetupUrl: "https://example.com/settings/alice/tfa",
  instructions: "Click Add Security Key and choose Jive (acme)",
  signerConfigured: true,
  verified: false,
  verifiedAt: null,
  ...overrides,
});

describe("passkeySetupUrl", () => {
  test("accepts clean https URLs whose origin matches rpId", () => {
    expect(passkeySetupUrl({ rpId: "www.npmjs.com", tfaSetupUrl: "https://www.npmjs.com/settings/jive-bot/tfa" }))
      .toBe("https://www.npmjs.com/settings/jive-bot/tfa");
    expect(passkeySetupUrl({ rpId: "WWW.NPMJS.COM", tfaSetupUrl: "https://www.npmjs.com/settings/jive-bot/tfa?tab=keys" }))
      .toBe("https://www.npmjs.com/settings/jive-bot/tfa?tab=keys");
    expect(passkeySetupUrl({ rpId: "github.com", tfaSetupUrl: "https://github.com:443/settings/security#passkeys" }))
      .toBe("https://github.com/settings/security#passkeys");
  });

  test.each([
    { name: "null URL", rpId: "example.com", tfaSetupUrl: null },
    { name: "empty URL", rpId: "example.com", tfaSetupUrl: "" },
    { name: "leading whitespace", rpId: "example.com", tfaSetupUrl: " https://example.com/tfa" },
    { name: "control character", rpId: "example.com", tfaSetupUrl: "https://example.com/tfa\n" },
    { name: "http scheme", rpId: "example.com", tfaSetupUrl: "http://example.com/tfa" },
    { name: "javascript scheme", rpId: "example.com", tfaSetupUrl: "javascript:alert(1)" },
    { name: "data scheme", rpId: "example.com", tfaSetupUrl: "data:text/html,hi" },
    { name: "different host", rpId: "example.com", tfaSetupUrl: "https://evil.com/tfa" },
    { name: "suffix spoof host", rpId: "example.com", tfaSetupUrl: "https://example.com.evil.com/tfa" },
    { name: "subdomain mismatch", rpId: "www.npmjs.com", tfaSetupUrl: "https://sub.www.npmjs.com/tfa" },
    { name: "apex when rpId has www", rpId: "www.npmjs.com", tfaSetupUrl: "https://npmjs.com/tfa" },
    { name: "non-default port", rpId: "example.com", tfaSetupUrl: "https://example.com:8443/tfa" },
    { name: "embedded username", rpId: "example.com", tfaSetupUrl: "https://user@example.com/tfa" },
    { name: "embedded credentials", rpId: "example.com", tfaSetupUrl: "https://user:pass@example.com/tfa" },
    { name: "invalid URL syntax", rpId: "example.com", tfaSetupUrl: "not-a-url" },
    { name: "empty rpId", rpId: "", tfaSetupUrl: "https://example.com/tfa" },
    { name: "single-label rpId", rpId: "localhost", tfaSetupUrl: "https://localhost/tfa" },
    { name: "path in rpId", rpId: "example.com/tfa", tfaSetupUrl: "https://example.com/tfa" },
    { name: "port in rpId", rpId: "example.com:443", tfaSetupUrl: "https://example.com/tfa" },
  ])("rejects $name", ({ rpId, tfaSetupUrl }) => {
    expect(passkeySetupUrl({ rpId, tfaSetupUrl })).toBeUndefined();
  });
});

describe("decodePasskeySetup", () => {
  test("returns undefined when omitted or null for backward compatibility with older org servers", () => {
    expect(decodePasskeySetup(undefined)).toBeUndefined();
    expect(decodePasskeySetup(null)).toBeUndefined();
    expect(decodePasskeySetup("invalid")).toBeUndefined();
    expect(decodePasskeySetup({ rpId: "example.com" })).toBeUndefined();
  });

  test("decodes valid verified and unverified payloads", () => {
    const pending = unverifiedSetup();
    expect(decodePasskeySetup(pending)).toEqual(pending);

    const verified: PasskeySetup = {
      rpId: "www.npmjs.com",
      tfaSetupUrl: null,
      instructions: "Click Add Security Key and choose Jive (jive-sh)",
      signerConfigured: true,
      verified: true,
      verifiedAt: 1_700_000_000_000,
    };
    expect(decodePasskeySetup(verified)).toEqual(verified);
  });
});

describe("markPasskeyVerifiedOnClient", () => {
  test("invokes connectors:markPasskeyVerified and returns verified status", async () => {
    const calls: Array<{ name: string; args: unknown }> = [];
    const expected: MarkPasskeyVerifiedResult = {
      status: "verified",
      connectionId: "npm:conn-1",
      account: "jive-bot",
      passkeyId: "pk_123",
      verifiedAt: 1_700_000_000_000,
    };
    const result = await markPasskeyVerifiedOnClient(
      {
        async mutation(ref, args) {
          calls.push({ name: getFunctionName(ref), args });
          return expected;
        },
      },
      "npm:conn-1",
    );
    expect(getFunctionName(markPasskeyVerifiedRef)).toBe("connectors:markPasskeyVerified");
    expect(calls).toEqual([{ name: "connectors:markPasskeyVerified", args: { connectionId: "npm:conn-1" } }]);
    expect(result).toEqual(expected);
  });

  test("preserves refused.reason when the org passkey has not been created yet", async () => {
    const refused: MarkPasskeyVerifiedResult = {
      status: "refused",
      reason: "No passkey found for www.npmjs.com yet. Add a security key first.",
    };
    const result = await markPasskeyVerifiedOnClient(
      {
        async mutation() {
          return refused;
        },
      },
      "npm:conn-1",
    );
    expect(result).toEqual(refused);
  });

  test("interprets verified, refused with reason, and blank refusal replies", () => {
    expect(interpretPasskeyVerifyReply({
      status: "verified",
      connectionId: "npm:conn-1",
      account: "jive-bot",
      passkeyId: "pk_1",
      verifiedAt: 123,
    })).toEqual({ verified: true });

    expect(interpretPasskeyVerifyReply({
      status: "refused",
      reason: "No passkey found for example.com yet.",
    })).toEqual({ verified: false, error: "No passkey found for example.com yet." });

    expect(interpretPasskeyVerifyReply({
      status: "refused",
      reason: "   ",
    })).toEqual({ verified: false, error: "Passkey not verified" });
  });
});

describe("passkeySetupView", () => {
  test("returns verified status indicator when passkeySetup.verified is true", () => {
    expect(passkeySetupView({
      connectorName: "Registry",
      passkeySetup: unverifiedSetup({ verified: true, verifiedAt: 123 }),
      canConnect: true,
    })).toEqual({
      mode: "verified",
      badge: "✓ Passkey registered",
      detail: "Automated 2FA ready",
    });
  });

  test("returns read-only pending state for non-owners when unverified", () => {
    expect(passkeySetupView({
      connectorName: "Registry",
      passkeySetup: unverifiedSetup(),
      canConnect: false,
    })).toEqual({
      mode: "member-pending",
      status: "Not registered",
      detail: "Owners only",
    });
  });

  test("builds generic setup card model gated on Step 1 until provider is enabled", () => {
    const blocked = passkeySetupView({
      connectorName: "GitHub",
      passkeySetup: unverifiedSetup({
        rpId: "github.com",
        tfaSetupUrl: "https://github.com/settings/security",
        instructions: "Click Add passkey and choose Jive (acme)",
      }),
      canConnect: true,
      providerGate: { kind: "disabled", platform: "android", canOpenSettings: true },
    });
    expect(blocked).toEqual({
      mode: "setup",
      title: "Register passkey for automated 2FA",
      prerequisite: {
        title: "Enable Jive as a passkey provider",
        ready: false,
        checking: false,
        statusLabel: "Required first",
        detail: "Turn on Jive under Passwords, passkeys & accounts, then return here.",
        settingsButtonLabel: "Open Passkey Settings",
        showRecheck: true,
        confirmButtonLabel: undefined,
      },
      actionsUnlocked: false,
      setupUrl: "https://github.com/settings/security",
      openLabel: "Open GitHub 2FA settings",
      instructions: "Click Add passkey and choose Jive (acme)",
      crossDeviceHint: undefined,
      signerWarning: undefined,
      confirmLabel: "I've added the key",
    });

    const unlocked = passkeySetupView({
      connectorName: "GitHub",
      passkeySetup: unverifiedSetup({
        rpId: "github.com",
        tfaSetupUrl: "https://github.com/settings/security",
        instructions: "Click Add passkey and choose Jive (acme)",
      }),
      canConnect: true,
      providerGate: { kind: "enabled" },
    });
    expect(unlocked).toEqual({
      mode: "setup",
      title: "Register passkey for automated 2FA",
      prerequisite: {
        title: "Enable Jive as a passkey provider",
        ready: true,
        checking: false,
        statusLabel: "✓ Enabled",
        detail: undefined,
        settingsButtonLabel: undefined,
        showRecheck: false,
        confirmButtonLabel: undefined,
      },
      actionsUnlocked: true,
      setupUrl: "https://github.com/settings/security",
      openLabel: "Open GitHub 2FA settings",
      instructions: "Click Add passkey and choose Jive (acme)",
      crossDeviceHint: undefined,
      signerWarning: undefined,
      confirmLabel: "I've added the key",
    });

    const webReady = passkeySetupView({
      connectorName: "GitHub",
      passkeySetup: unverifiedSetup({
        rpId: "github.com",
        tfaSetupUrl: "https://github.com/settings/security",
        instructions: "Click Add passkey and choose Jive (acme)",
      }),
      canConnect: true,
      providerGate: { kind: "web-ready", deviceName: "Pixel 9" },
    });
    expect(webReady).toEqual({
      mode: "setup",
      title: "Register passkey for automated 2FA",
      prerequisite: {
        title: "Enable Jive as a passkey provider",
        ready: true,
        checking: false,
        statusLabel: "✓ Enabled",
        detail: "Passkey provider ready on Pixel 9",
        settingsButtonLabel: undefined,
        showRecheck: false,
        confirmButtonLabel: undefined,
      },
      actionsUnlocked: true,
      setupUrl: "https://github.com/settings/security",
      openLabel: "Open GitHub 2FA settings",
      instructions: "Click Add passkey and choose Jive (acme)",
      crossDeviceHint: "Pick Jive on Pixel 9, or choose “Use a phone or tablet” and scan the QR code from a computer.",
      signerWarning: undefined,
      confirmLabel: "I've added the key",
    });
  });

  test("omits invalid deep links and surfaces signer warning when signerConfigured is false", () => {
    const view = passkeySetupView({
      connectorName: "Example",
      passkeySetup: unverifiedSetup({
        rpId: "example.com",
        tfaSetupUrl: "https://evil.com/phish",
        signerConfigured: false,
      }),
      canConnect: true,
      providerGate: { kind: "enabled" },
    });
    expect(view.mode).toBe("setup");
    if (view.mode === "setup") {
      expect(view.setupUrl).toBeUndefined();
      expect(view.actionsUnlocked).toBe(true);
      expect(view.instructions).toBe("Click Add Security Key and choose Jive (acme)");
      expect(view.signerWarning).toBe("Passkey signer isn’t configured on this organization’s server yet.");
    }
  });
});

describe("resolvePasskeyProviderGate and passkeyProviderStepView", () => {
  test("enforces OS detection on native Android/iOS/macOS without a manual bypass when disabled", () => {
    const androidDisabled = resolvePasskeyProviderGate({
      platform: "android",
      canCheckProviderStatus: true,
      canOpenProviderSettings: true,
      status: "disabled",
      manuallyConfirmed: true, // ignored on OS-verified disabled!
    });
    expect(androidDisabled).toEqual({ kind: "disabled", platform: "android", canOpenSettings: true });
    expect(passkeyProviderStepView(androidDisabled)).toEqual({
      title: "Enable Jive as a passkey provider",
      ready: false,
      checking: false,
      statusLabel: "Required first",
      detail: "Turn on Jive under Passwords, passkeys & accounts, then return here.",
      settingsButtonLabel: "Open Passkey Settings",
      showRecheck: true,
      confirmButtonLabel: undefined,
    });

    const iosDisabled = resolvePasskeyProviderGate({
      platform: "ios",
      canCheckProviderStatus: true,
      canOpenProviderSettings: true,
      status: "disabled",
      manuallyConfirmed: false,
    });
    expect(passkeyProviderStepView(iosDisabled).detail).toContain("Settings › General › AutoFill & Passwords");
    expect(passkeyProviderStepView(iosDisabled).confirmButtonLabel).toBeUndefined();

    const macDisabled = resolvePasskeyProviderGate({
      platform: "macos",
      canCheckProviderStatus: true,
      canOpenProviderSettings: true,
      status: "disabled",
      manuallyConfirmed: false,
    });
    expect(passkeyProviderStepView(macDisabled).detail).toContain("System Settings › General › AutoFill & Passwords");

    const checking = resolvePasskeyProviderGate({
      platform: "android",
      canCheckProviderStatus: true,
      canOpenProviderSettings: true,
      status: "checking",
      manuallyConfirmed: false,
    });
    expect(passkeyProviderStepView(checking)).toMatchObject({ ready: false, checking: true, statusLabel: "Checking…" });

    const enabled = resolvePasskeyProviderGate({
      platform: "android",
      canCheckProviderStatus: true,
      canOpenProviderSettings: true,
      status: "enabled",
      manuallyConfirmed: false,
    });
    expect(passkeyProviderStepView(enabled)).toMatchObject({ ready: true, checking: false, statusLabel: "✓ Enabled" });
  });

  test("reactively gates web on sessions:passkeyProviders with hard block at 0 devices and automatic unlock at ≥1 device", () => {
    const webLoading = resolvePasskeyProviderGate({
      platform: "web",
      canCheckProviderStatus: false,
      canOpenProviderSettings: false,
      status: "unavailable",
      manuallyConfirmed: true,
      webProviders: { status: "loading" },
    });
    expect(webLoading).toEqual({ kind: "checking", scope: "account" });
    expect(passkeyProviderStepView(webLoading)).toEqual({
      title: "Enable Jive as a passkey provider",
      ready: false,
      checking: true,
      statusLabel: "Checking…",
      detail: "Checking whether Jive is enabled as a passkey provider on your devices…",
      settingsButtonLabel: undefined,
      showRecheck: false,
      confirmButtonLabel: undefined,
    });

    const webBlocked = resolvePasskeyProviderGate({
      platform: "web",
      canCheckProviderStatus: false,
      canOpenProviderSettings: false,
      status: "unavailable",
      manuallyConfirmed: true, // ignored when live session status has 0 ready devices!
      webProviders: { status: "live", devices: [] },
    });
    expect(webBlocked).toEqual({ kind: "web-blocked" });
    expect(passkeyProviderStepView(webBlocked)).toEqual({
      title: "Enable Jive as a passkey provider",
      ready: false,
      checking: false,
      statusLabel: "Required first",
      detail: "Install and open the Jive app on a signed-in device, then enable Jive as a passkey provider in its system settings. This step unlocks automatically once enabled.",
      settingsButtonLabel: undefined,
      showRecheck: false,
      confirmButtonLabel: undefined,
    });

    const webReadyNamed = resolvePasskeyProviderGate({
      platform: "web",
      canCheckProviderStatus: false,
      canOpenProviderSettings: false,
      status: "unavailable",
      manuallyConfirmed: false,
      webProviders: { status: "live", devices: [{ name: "Pixel 9", osName: "Android" }] },
    });
    expect(webReadyNamed).toEqual({ kind: "web-ready", deviceName: "Pixel 9" });
    expect(passkeyProviderStepView(webReadyNamed)).toEqual({
      title: "Enable Jive as a passkey provider",
      ready: true,
      checking: false,
      statusLabel: "✓ Enabled",
      detail: "Passkey provider ready on Pixel 9",
      settingsButtonLabel: undefined,
      showRecheck: false,
      confirmButtonLabel: undefined,
    });

    const webReadyUnnamed = resolvePasskeyProviderGate({
      platform: "web",
      canCheckProviderStatus: false,
      canOpenProviderSettings: false,
      status: "unavailable",
      manuallyConfirmed: false,
      webProviders: { status: "live", devices: [{}] },
    });
    expect(webReadyUnnamed).toEqual({ kind: "web-ready", deviceName: undefined });
    expect(passkeyProviderStepView(webReadyUnnamed)).toMatchObject({
      ready: true,
      statusLabel: "✓ Enabled",
      detail: "Passkey provider ready on your device",
    });

    // Older servers / unavailable query falls back to explicit confirmation.
    const webFallback = resolvePasskeyProviderGate({
      platform: "web",
      canCheckProviderStatus: false,
      canOpenProviderSettings: false,
      status: "unavailable",
      manuallyConfirmed: false,
      webProviders: { status: "unavailable" },
    });
    expect(passkeyProviderStepView(webFallback)).toEqual({
      title: "Enable Jive as a passkey provider",
      ready: false,
      checking: false,
      statusLabel: "Required first",
      detail: "Make sure the Jive app is installed and enabled as a passkey provider on your device.",
      settingsButtonLabel: undefined,
      showRecheck: false,
      confirmButtonLabel: "I've enabled it",
    });

    const webFallbackConfirmed = resolvePasskeyProviderGate({
      platform: "web",
      canCheckProviderStatus: false,
      canOpenProviderSettings: false,
      status: "unavailable",
      manuallyConfirmed: true,
      webProviders: { status: "unavailable" },
    });
    expect(passkeyProviderStepView(webFallbackConfirmed)).toMatchObject({ ready: true, statusLabel: "✓ Enabled" });

    const olderNative = resolvePasskeyProviderGate({
      platform: "android",
      canCheckProviderStatus: false,
      canOpenProviderSettings: true,
      status: "unavailable",
      manuallyConfirmed: false,
    });
    expect(passkeyProviderStepView(olderNative)).toMatchObject({
      ready: false,
      settingsButtonLabel: "Open Settings",
      confirmButtonLabel: "I've enabled it",
    });

    const unsupportedOs = resolvePasskeyProviderGate({
      platform: "android",
      canCheckProviderStatus: true,
      canOpenProviderSettings: true,
      status: "unsupported-os",
      manuallyConfirmed: false,
    });
    expect(passkeyProviderStepView(unsupportedOs)).toMatchObject({
      ready: false,
      settingsButtonLabel: undefined,
      confirmButtonLabel: "I've enabled it",
    });
    expect(passkeyProviderStepView(unsupportedOs).detail).toContain("Android 14+");
  });

  test("readyPasskeyDeviceLabel prefers name, falls back to osName, and handles unnamed devices", () => {
    expect(readyPasskeyDeviceLabel([{ name: "  Pixel 9  ", osName: "Android" }])).toBe("Pixel 9");
    expect(readyPasskeyDeviceLabel([{ name: "   ", osName: "Android" }])).toBe("Android");
    expect(readyPasskeyDeviceLabel([{}, { name: "iPhone 16" }])).toBe("iPhone 16");
    expect(readyPasskeyDeviceLabel([{}])).toBeUndefined();
    expect(readyPasskeyDeviceLabel([])).toBeUndefined();
  });
});

describe("safeAndroidInstallUrl", () => {
  test("accepts clean https install links and rejects unsafe schemes or malformed values", () => {
    expect(safeAndroidInstallUrl("https://expo.dev/artifacts/eas/abc123.apk")).toBe("https://expo.dev/artifacts/eas/abc123.apk");
    expect(safeAndroidInstallUrl("http://expo.dev/app.apk")).toBeUndefined();
    expect(safeAndroidInstallUrl("javascript:alert(1)")).toBeUndefined();
    expect(safeAndroidInstallUrl("https://user:pass@expo.dev/app.apk")).toBeUndefined();
    expect(safeAndroidInstallUrl(" https://expo.dev/app.apk")).toBeUndefined();
    expect(safeAndroidInstallUrl(null)).toBeUndefined();
    expect(safeAndroidInstallUrl(undefined)).toBeUndefined();
  });
});
