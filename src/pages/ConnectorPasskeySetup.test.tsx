import { beforeEach, describe, expect, mock, test } from "bun:test";
import { cloneElement, createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import type { MarkPasskeyVerifiedResult, PasskeySetup } from "../connectorPasskeySetup";
import { hasData, LiveRead } from "../convex/liveRead";

const openedUrls: string[] = [];
const buttonHandlers = new Map<string, () => void>();
const platformState = { OS: "web" as "web" | "ios" | "android" };
const markPasskeyCalls: string[] = [];
let nextVerifyReply: MarkPasskeyVerifiedResult = { status: "refused", reason: "Not registered yet" };

await mock.module("react-native", () => ({
  Platform: platformState,
  // Test files share one process, so every fake of react-native has the names any of them needs.
  AppState: { currentState: "active", addEventListener: () => ({ remove() {} }) },
  Linking: {
    openURL: async (url: string) => {
      openedUrls.push(url);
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
    if (typeof children === "string" && onPress !== undefined) buttonHandlers.set(children, onPress);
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
  markPasskeyVerified: async ({ connectionId }: { readonly connectionId: string }) => {
    markPasskeyCalls.push(connectionId);
    return nextVerifyReply;
  },
}));

await mock.module("../liveQueries", () => ({ hasData, useOrganizationQuery: () => LiveRead.Live({ data: npmTrustRows }) }));

const { ConnectorPasskeySetup } = await import("./ConnectorPasskeySetup");
const { NpmTrustedPublishing } = await import("./NpmTrustedPublishing");

const org = { name: "jive-sh", codeRepositories: [], convexServer: { hosting: "managed" as const, url: "https://org.convex.cloud" } };

const baseSetup = (overrides: Partial<PasskeySetup> = {}): PasskeySetup => ({
  rpId: "registry.example.org",
  tfaSetupUrl: "https://registry.example.org/settings/bot/tfa",
  instructions: "Click Add Security Key and choose Jive (jive-sh)",
  signerConfigured: true,
  verified: false,
  verifiedAt: null,
  ...overrides,
});

beforeEach(() => {
  openedUrls.length = 0;
  markPasskeyCalls.length = 0;
  buttonHandlers.clear();
  platformState.OS = "web";
  nextVerifyReply = { status: "refused", reason: "Not registered yet" };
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
    expect(html).not.toContain("I&#x27;ve added the key");
    expect(html).not.toContain("<a ");
  });

  test("renders inline setup card with validated web deep link, OS settings note, and verify button", async () => {
    const html = renderToStaticMarkup(createElement(ConnectorPasskeySetup, {
      organization: org,
      connectorName: "Example Registry",
      connectionId: "example:conn-1",
      passkeySetup: baseSetup(),
      canConnect: true,
    }));
    expect(html).toContain("Register passkey for automated 2FA");
    expect(html).toContain("Click Add Security Key and choose Jive (jive-sh)");
    expect(html).toContain("Passwords/Passkeys settings on your iPhone, Mac, or Android");
    expect(html).toContain("href=\"https://registry.example.org/settings/bot/tfa\"");
    expect(html).toContain("target=\"_blank\"");
    expect(html).toContain("rel=\"noopener noreferrer\"");
    expect(html).toContain("Open Example Registry 2FA settings");
    expect(html).toContain("I&#x27;ve added the key");

    buttonHandlers.get("I've added the key")?.();
    await Promise.resolve();
    expect(markPasskeyCalls).toEqual(["example:conn-1"]);
  });

  test("never renders a link when tfaSetupUrl fails strict https origin validation", () => {
    const html = renderToStaticMarkup(createElement(ConnectorPasskeySetup, {
      organization: org,
      connectorName: "Example Registry",
      connectionId: "example:conn-1",
      passkeySetup: baseSetup({ tfaSetupUrl: "https://evil.example.net/steal" }),
      canConnect: true,
    }));
    expect(html).not.toContain("<a ");
    expect(html).not.toContain("evil.example.net");
    expect(html).toContain("I&#x27;ve added the key");
  });

  test("renders native link button using Linking.openURL on native platforms", async () => {
    platformState.OS = "ios";
    const html = renderToStaticMarkup(createElement(ConnectorPasskeySetup, {
      organization: org,
      connectorName: "Example Registry",
      connectionId: "example:conn-1",
      passkeySetup: baseSetup(),
      canConnect: true,
    }));
    expect(html).not.toContain("<a ");
    expect(html).toContain("data-role=\"link\"");
    expect(html).toContain("Open Example Registry 2FA settings");

    buttonHandlers.get("Open Example Registry 2FA settings")?.();
    await Promise.resolve();
    expect(openedUrls).toEqual(["https://registry.example.org/settings/bot/tfa"]);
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

  test("ConnectorPasskeySetup has no hardcoded npm strings and AddConnector removes dead Extension only copy", () => {
    const passkeyComponent = readFileSync(new URL("./ConnectorPasskeySetup.tsx", import.meta.url), "utf8");
    const addConnector = readFileSync(new URL("./AddConnector.tsx", import.meta.url), "utf8");
    expect(passkeyComponent.toLowerCase()).not.toContain("npm");
    expect(addConnector).not.toContain("Extension only");
  });
});
