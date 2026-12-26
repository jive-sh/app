import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { cloneElement, createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import type { PasskeySetup, PasskeyVerifyReply } from "../connectorPasskeySetup";
import { ConvexError } from "../convex/functions";
import { hasData, LiveRead } from "../convex/liveRead";

const openedUrls: string[] = [];
let openSettingsCalls = 0;
const buttonHandlers = new Map<string, { readonly disabled: boolean; readonly onPress: () => void }>();
const platformState = { OS: "web" as "web" | "ios" | "android" | "macos" };
const markPasskeyCalls: string[] = [];
const reportedStatuses: Array<{ readonly sessionToken: string; readonly status: string }> = [];
let nextVerifyReply: PasskeyVerifyReply = { status: "refused", reason: "Not registered yet" };
let mockSessionToken: string | undefined = "session-token-1";
let webPasskeyProvidersRead: LiveRead<ReadonlyArray<{
  readonly sessionId: string;
  readonly name?: string;
  readonly osName?: string;
  readonly thisDevice: boolean;
  readonly thisSession: boolean;
  readonly passkeyProviderEnabled: true;
}>> = LiveRead.Live({ data: [] });

const expoGlobal = globalThis as { expo?: { modules?: Record<string, unknown> } };
const previousExpo = expoGlobal.expo;

await mock.module("react-native", () => ({
  Platform: platformState,
  // Test files share one process, so every fake of react-native has the names any of them needs.
  AppState: { currentState: "active", addEventListener: () => ({ remove() {} }) },
  Linking: {
    openURL: async (url: string) => {
      openedUrls.push(url);
    },
    openSettings: async () => {
      openSettingsCalls++;
    },
  },
}));

await mock.module("../appUpdate", () => ({
  useHoldRestart: () => undefined,
  withoutRestart: async <T,>(run: () => Promise<T>) => await run(),
}));

const PassThrough = ({ children, render }: { readonly children?: ReactNode; readonly render?: ReactElement<{ children?: ReactNode }> }) =>
  render !== undefined && isValidElement(render) ? cloneElement(render, undefined, children) : createElement("div", null, children);

const TextNode = ({ children, render }: { readonly children?: ReactNode; readonly render?: ReactElement<{ children?: ReactNode }> }) =>
  render !== undefined && isValidElement(render) ? cloneElement(render, undefined, children) : createElement("span", null, children);

await mock.module("../theme/tamagui", () => ({
  XStack: PassThrough,
  YStack: PassThrough,
  Spinner: () => createElement("span", null, "Loading"),
}));

await mock.module("../theme/components", () => ({
  Text: TextNode,
  Value: TextNode,
  TrustedLabel: TextNode,
  ErrorText: ({ children }: { readonly children?: ReactNode }) => createElement("p", { role: "alert" }, children),
  Actions: PassThrough,
  ActionButton: ({
    children,
    disabled,
    role,
    onPress,
  }: {
    readonly children?: ReactNode;
    readonly disabled?: boolean;
    readonly role?: string;
    readonly onPress?: () => void;
  }) => {
    if (typeof children === "string" && onPress !== undefined) {
      buttonHandlers.set(children, { disabled: disabled === true, onPress });
    }
    return createElement("button", { disabled, "data-role": role }, children);
  },
}));

await mock.module("../theme/rows", () => ({
  Dim: TextNode,
}));

const npmTrustRows: Record<string, ReadonlyArray<{ packageName: string; repository: string; workflowFile: string; environment: string; verified: boolean }>> = {
  "npm:conn-1": [
    { packageName: "jive-connector-npm", repository: "jive-sh/jive-connector-npm", workflowFile: "pipeline.yml", environment: "latest", verified: true },
    { packageName: "jive-connector-github", repository: "jive-sh/jive-connector-github", workflowFile: "pipeline.yml", environment: "latest", verified: false },
  ],
};

await mock.module("../organizationConnectorsData", () => ({
  CONNECTORS_UNAVAILABLE: "Connectors unavailable",
  completePasskeySetup: async ({ connectionId }: { readonly connectionId: string }) => {
    markPasskeyCalls.push(connectionId);
    return nextVerifyReply;
  },
}));

await mock.module("../passkeyProvider/reporter", () => ({
  passkeyProviderReporter: {
    checkAndReport: async () => false,
    reportStatus: async (sessionToken: string, status: string) => {
      reportedStatuses.push({ sessionToken, status });
      return true;
    },
    reset: () => undefined,
  },
}));

await mock.module("../liveQueries", () => ({
  hasData,
  useLiveSession: () => mockSessionToken,
  useLiveQuery: (_query: unknown, args: unknown) => args === "skip" ? LiveRead.Loading() : webPasskeyProvidersRead,
  useOrganizationQuery: () => LiveRead.Live({ data: npmTrustRows }),
}));

const { ConnectorPasskeySetup } = await import("./ConnectorPasskeySetup");
const { NpmTrustedPublishing } = await import("./NpmTrustedPublishing");

const org = { name: "jive-sh", codeRepositories: [], convexServer: { hosting: "managed" as const, url: "https://org.convex.cloud" } };

const baseSetup = (overrides: Partial<PasskeySetup> = {}): PasskeySetup => ({
  completion: { _tag: "CompleteStep", step: "passkey" },
  rpId: "registry.example.org",
  tfaSetupUrl: "https://registry.example.org/settings/bot/tfa",
  instructions: "Click Add Security Key and choose Jive (jive-sh)",
  signerConfigured: true,
  verified: false,
  verifiedAt: null,
  ...overrides,
});

function installNativeModule(options: { enabled: boolean; supported?: boolean; onOpenSettings?: () => void; legacy010?: boolean }) {
  const base = {
    async syncSession() {},
    async syncOrganizations() {},
    async syncPasskeys() {},
    async clearAll() {},
    async getProviderState() {
      return { enabled: options.enabled, supportsIncrementalUpdates: true, supported: options.supported ?? true };
    },
  };
  expoGlobal.expo = {
    modules: {
      JivePasskeyProvider: options.legacy010
        ? base
        : {
          ...base,
          async isProviderEnabled() {
            return options.enabled;
          },
          async openProviderSettings() {
            options.onOpenSettings?.();
            return true;
          },
        },
    },
  };
}

beforeEach(() => {
  openedUrls.length = 0;
  openSettingsCalls = 0;
  markPasskeyCalls.length = 0;
  reportedStatuses.length = 0;
  buttonHandlers.clear();
  platformState.OS = "web";
  nextVerifyReply = { status: "refused", reason: "Not registered yet" };
  mockSessionToken = "session-token-1";
  webPasskeyProvidersRead = LiveRead.Live({ data: [] });
  delete expoGlobal.expo;
});

afterEach(() => {
  if (previousExpo === undefined) delete expoGlobal.expo;
  else expoGlobal.expo = previousExpo;
});

describe("ConnectorPasskeySetup rendering", () => {
  test("renders subtle verified indicator when passkeySetup.verified is true", () => {
    const html = renderToStaticMarkup(createElement(ConnectorPasskeySetup, {
      organization: org,
      connectorName: "Example Registry",
      connectionId: "example:conn-1",
      passkeySetup: baseSetup({ verified: true, verifiedAt: 1_700_000_000_000 }),
      canConnect: true,
    }));
    expect(html).toContain("✓ Passkey registered");
    expect(html).toContain("Automated 2FA ready");
    expect(html).not.toContain("Enable Jive as a passkey provider");
    expect(html).not.toContain("I&#x27;ve added the key");
    expect(html).not.toContain("<a ");
  });

  test("shows Checking state on web while sessions:passkeyProviders is loading", () => {
    webPasskeyProvidersRead = LiveRead.Loading();
    const html = renderToStaticMarkup(createElement(ConnectorPasskeySetup, {
      organization: org,
      connectorName: "Example Registry",
      connectionId: "example:conn-1",
      passkeySetup: baseSetup(),
      canConnect: true,
    }));
    expect(html).toContain("1. Enable Jive as a passkey provider");
    expect(html).toContain("Checking…");
    expect(html).not.toContain("I&#x27;ve enabled it");
    expect(html).not.toContain("https://registry.example.org/settings/bot/tfa");
    expect(buttonHandlers.get("Open Example Registry 2FA settings")?.disabled).toBe(true);
    expect(buttonHandlers.get("I've added the key")?.disabled).toBe(true);
  });

  test("hard-blocks Step 2 deep link and Step 3 verify on web with no manual bypass when 0 devices are ready", () => {
    webPasskeyProvidersRead = LiveRead.Live({ data: [] });
    const html = renderToStaticMarkup(createElement(ConnectorPasskeySetup, {
      organization: org,
      connectorName: "Example Registry",
      connectionId: "example:conn-1",
      passkeySetup: baseSetup(),
      canConnect: true,
      initialAndroidInstallUrl: "https://expo.dev/artifacts/jive.apk",
    }));
    expect(html).toContain("Register passkey for automated 2FA");
    expect(html).toContain("1. Enable Jive as a passkey provider");
    expect(html).toContain("Required first");
    expect(html).toContain("Install and open the Jive app on a signed-in device");
    expect(html).toContain("Install the Jive app");
    expect(html).toContain("href=\"https://expo.dev/artifacts/jive.apk\"");
    // Hard block: no manual bypass button when live session status reports 0 ready devices.
    expect(html).not.toContain("I&#x27;ve enabled it");
    // Step 2 link is gated behind a disabled button, never an active external 2FA <a> tag.
    expect(html).not.toContain("https://registry.example.org/settings/bot/tfa");
    expect(buttonHandlers.get("Open Example Registry 2FA settings")?.disabled).toBe(true);
    expect(buttonHandlers.get("I've added the key")?.disabled).toBe(true);
  });

  test("automatically unlocks web Step 2 deep link and Step 3 verify when ≥1 signed-in device is ready", async () => {
    webPasskeyProvidersRead = LiveRead.Live({
      data: [{
        sessionId: "sess-android",
        name: "Pixel 9",
        osName: "Android",
        thisDevice: false,
        thisSession: false,
        passkeyProviderEnabled: true,
      }],
    });
    const html = renderToStaticMarkup(createElement(ConnectorPasskeySetup, {
      organization: org,
      connectorName: "Example Registry",
      connectionId: "example:conn-1",
      passkeySetup: baseSetup(),
      canConnect: true,
    }));
    expect(html).toContain("1. Enable Jive as a passkey provider");
    expect(html).toContain("✓ Enabled");
    expect(html).toContain("Passkey provider ready on Pixel 9");
    expect(html).toContain("Use a phone or tablet");
    expect(html).not.toContain("I&#x27;ve enabled it");
    expect(html).toContain("Click Add Security Key and choose Jive (jive-sh)");
    expect(html).toContain("href=\"https://registry.example.org/settings/bot/tfa\"");
    expect(html).toContain("target=\"_blank\"");
    expect(html).toContain("rel=\"noopener noreferrer\"");
    expect(html).toContain("Open Example Registry 2FA settings");
    expect(buttonHandlers.get("I've added the key")?.disabled).toBe(false);

    buttonHandlers.get("I've added the key")?.onPress();
    await Promise.resolve();
    expect(markPasskeyCalls).toEqual(["example:conn-1"]);
  });

  test("shows generic device wording when the ready device has no name", () => {
    webPasskeyProvidersRead = LiveRead.Live({
      data: [{
        sessionId: "sess-unnamed",
        thisDevice: false,
        thisSession: false,
        passkeyProviderEnabled: true,
      }],
    });
    const html = renderToStaticMarkup(createElement(ConnectorPasskeySetup, {
      organization: org,
      connectorName: "Example Registry",
      connectionId: "example:conn-1",
      passkeySetup: baseSetup(),
      canConnect: true,
    }));
    expect(html).toContain("✓ Enabled");
    expect(html).toContain("Passkey provider ready on your device");
    expect(html).toContain("Pick Jive on your device");
  });

  test("falls back gracefully on web when sessions:passkeyProviders fails on an older server, but never on ended session", () => {
    webPasskeyProvidersRead = LiveRead.Failed({ error: new Error("Could not find public function") });
    const fallbackHtml = renderToStaticMarkup(createElement(ConnectorPasskeySetup, {
      organization: org,
      connectorName: "Example Registry",
      connectionId: "example:conn-1",
      passkeySetup: baseSetup(),
      canConnect: true,
    }));
    expect(fallbackHtml).toContain("Required first");
    expect(fallbackHtml).toContain("I&#x27;ve enabled it");

    webPasskeyProvidersRead = LiveRead.Failed({ error: new ConvexError("The session token opens no live session. Sign in again.") });
    const endedHtml = renderToStaticMarkup(createElement(ConnectorPasskeySetup, {
      organization: org,
      connectorName: "Example Registry",
      connectionId: "example:conn-1",
      passkeySetup: baseSetup(),
      canConnect: true,
    }));
    expect(endedHtml).toContain("Checking…");
    expect(endedHtml).not.toContain("I&#x27;ve enabled it");
  });

  test("never renders a link when tfaSetupUrl fails strict https origin validation even after Step 1", () => {
    webPasskeyProvidersRead = LiveRead.Live({
      data: [{
        sessionId: "sess-android",
        name: "Pixel 9",
        thisDevice: false,
        thisSession: false,
        passkeyProviderEnabled: true,
      }],
    });
    const html = renderToStaticMarkup(createElement(ConnectorPasskeySetup, {
      organization: org,
      connectorName: "Example Registry",
      connectionId: "example:conn-1",
      passkeySetup: baseSetup({ tfaSetupUrl: "https://evil.example.net/steal" }),
      canConnect: true,
    }));
    expect(html).not.toContain("<a ");
    expect(html).not.toContain("evil.example.net");
    expect(html).toContain("2. Add a security key");
    expect(html).toContain("I&#x27;ve added the key");
  });

  test("enforces Step 1 on Android 14+ when OS provider is disabled, opens settings, and reports status on re-check", async () => {
    platformState.OS = "android";
    let nativeSettingsOpened = 0;
    installNativeModule({
      enabled: false,
      onOpenSettings: () => {
        nativeSettingsOpened++;
      },
    });

    const html = renderToStaticMarkup(createElement(ConnectorPasskeySetup, {
      organization: org,
      connectorName: "Example Registry",
      connectionId: "example:conn-1",
      passkeySetup: baseSetup(),
      canConnect: true,
      initialProviderStatus: "disabled",
    }));
    expect(html).toContain("1. Enable Jive as a passkey provider");
    expect(html).toContain("Required first");
    expect(html).toContain("Turn on Jive under Passwords, passkeys &amp; accounts, then return here.");
    expect(html).toContain("Open Passkey Settings");
    expect(html).toContain("Check again");
    // No manual bypass while Android natively reports Jive is disabled.
    expect(html).not.toContain("I&#x27;ve enabled it");
    expect(buttonHandlers.get("Open Example Registry 2FA settings")?.disabled).toBe(true);
    expect(buttonHandlers.get("I've added the key")?.disabled).toBe(true);

    buttonHandlers.get("Open Passkey Settings")?.onPress();
    await Promise.resolve();
    expect(nativeSettingsOpened).toBe(1);
    expect(openSettingsCalls).toBe(0);

    // Re-checking status immediately reports the live OS status to sessions:reportPasskeyProvider.
    installNativeModule({ enabled: true });
    buttonHandlers.get("Check again")?.onPress();
    await Promise.resolve();
    await Promise.resolve();
    expect(reportedStatuses).toEqual([{ sessionToken: "session-token-1", status: "enabled" }]);
  });

  test("unlocks native deep link and verify button on Android 14+ and iOS 17+ once OS provider is enabled", async () => {
    platformState.OS = "ios";
    installNativeModule({ enabled: true });

    const html = renderToStaticMarkup(createElement(ConnectorPasskeySetup, {
      organization: org,
      connectorName: "Example Registry",
      connectionId: "example:conn-1",
      passkeySetup: baseSetup(),
      canConnect: true,
      initialProviderStatus: "enabled",
    }));
    expect(html).toContain("✓ Enabled");
    expect(html).not.toContain("Open Passkey Settings");
    expect(html).not.toContain("<a ");
    expect(html).toContain("data-role=\"link\"");
    expect(html).toContain("Open Example Registry 2FA settings");
    expect(buttonHandlers.get("Open Example Registry 2FA settings")?.disabled).toBe(false);
    expect(buttonHandlers.get("I've added the key")?.disabled).toBe(false);

    buttonHandlers.get("Open Example Registry 2FA settings")?.onPress();
    await Promise.resolve();
    expect(openedUrls).toEqual(["https://registry.example.org/settings/bot/tfa"]);
  });

  test("degrades cleanly on older 0.10.0 native builds without isProviderEnabled / openProviderSettings", async () => {
    platformState.OS = "android";
    installNativeModule({ enabled: true, legacy010: true });

    const html = renderToStaticMarkup(createElement(ConnectorPasskeySetup, {
      organization: org,
      connectorName: "Example Registry",
      connectionId: "example:conn-1",
      passkeySetup: baseSetup(),
      canConnect: true,
    }));
    expect(html).toContain("Required first");
    expect(html).toContain("Open Settings");
    expect(html).toContain("I&#x27;ve enabled it");
    expect(buttonHandlers.get("Open Example Registry 2FA settings")?.disabled).toBe(true);

    buttonHandlers.get("Open Settings")?.onPress();
    await Promise.resolve();
    expect(openSettingsCalls).toBe(1);
  });

  test("renders read-only status without owner actions when canConnect is false", () => {
    const html = renderToStaticMarkup(createElement(ConnectorPasskeySetup, {
      organization: org,
      connectorName: "Example Registry",
      connectionId: "example:conn-1",
      passkeySetup: baseSetup(),
      canConnect: false,
    }));
    expect(html).toContain("Not registered");
    expect(html).toContain("Owners only");
    expect(html).not.toContain("Enable Jive as a passkey provider");
    expect(html).not.toContain("I&#x27;ve added the key");
    expect(html).not.toContain("<a ");
  });
});

describe("NpmTrustedPublishing read-only status & source hygiene", () => {
  test("renders read-only trusted publishing status without manual approval UI", () => {
    const html = renderToStaticMarkup(createElement(NpmTrustedPublishing, {
      organization: org,
      connectionId: "npm:conn-1",
    }));
    expect(html).toContain("Trusted publishing");
    expect(html).toContain("jive-connector-npm");
    expect(html).toContain("✓ Verified");
    expect(html).toContain("jive-connector-github");
    expect(html).toContain("Not set up");
    expect(html).not.toContain("Approve on npm");
    expect(html).not.toContain("Set up trusted publishing");
    expect(html).not.toContain("Set up first release");
    expect(html).not.toContain("Skip two-factor authentication");
    expect(html).not.toContain("Open npm");
  });

  test("ConnectorPasskeySetup and connectorPasskeySetup have no hardcoded npm strings and AddConnector removes dead Extension only copy", () => {
    const passkeyComponent = readFileSync(new URL("./ConnectorPasskeySetup.tsx", import.meta.url), "utf8");
    const passkeyModel = readFileSync(new URL("../connectorPasskeySetup.ts", import.meta.url), "utf8");
    const addConnector = readFileSync(new URL("./AddConnector.tsx", import.meta.url), "utf8");
    expect(passkeyComponent.toLowerCase()).not.toContain("npm");
    expect(passkeyModel.toLowerCase()).not.toContain("npm");
    expect(addConnector).not.toContain("Extension only");
  });
});
