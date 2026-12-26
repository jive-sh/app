import { api } from "@jive-sh/server-client";
import { useCallback, useEffect, useRef, useState } from "react";
import { Linking, Platform } from "react-native";
import { useHoldRestart } from "../appUpdate";
import {
  interpretPasskeyVerifyReply,
  passkeySetupView,
  resolvePasskeyProviderGate,
  safeAndroidInstallUrl,
  type PasskeyPlatform,
  type PasskeySetup,
  type PasskeyVerifyReply,
  type WebPasskeyProvidersState,
} from "../connectorPasskeySetup";
import { onForeground } from "../foreground";
import { useLiveQuery, useLiveSession } from "../liveQueries";
import { completePasskeySetup } from "../organizationConnectorsData";
import { passkeyProviderBridge } from "../passkeyProvider";
import type { PasskeyProviderStatus } from "../passkeyProvider/interface";
import { passkeyProviderReporter } from "../passkeyProvider/reporter";
import { failureOf, isSessionEnded } from "../problem";
import type { Organization } from "../session";
import { ActionButton, Actions, ErrorText, Text, TrustedLabel, Value } from "../theme/components";
import { Dim } from "../theme/rows";
import { BORDER_WIDTH, RADIUS_CONTROL, WEIGHT_STRONG } from "../theme/shape";
import { XStack, YStack } from "../theme/tamagui";

const INSTALL_LINKS_PATH = "/install-links.json";

function currentPlatform(): PasskeyPlatform {
  if (Platform.OS === "web") return "web";
  if (Platform.OS === "android") return "android";
  if (Platform.OS === "ios") return "ios";
  if (Platform.OS === "macos") return "macos";
  return "other";
}

function isAndroidWebBrowser(): boolean {
  return Platform.OS === "web" && typeof navigator !== "undefined" && /Android/i.test(navigator.userAgent);
}

async function fetchAndroidInstallLink(): Promise<string | undefined> {
  const response = await fetch(INSTALL_LINKS_PATH, { cache: "no-store" });
  if (!response.ok) return undefined;
  const links = await response.json() as { android?: { url?: unknown } };
  return safeAndroidInstallUrl(links.android?.url);
}

export type ConnectorPasskeySetupProps = {
  readonly organization: Pick<Organization, "name" | "convexServer">;
  readonly connectorName: string;
  readonly connectionId: string;
  readonly passkeySetup: PasskeySetup;
  readonly canConnect: boolean;
  /** Optional override used in tests. */
  readonly onVerify?: (connectionId: string) => Promise<PasskeyVerifyReply>;
  /** Optional initial native provider status used in unit tests. */
  readonly initialProviderStatus?: "checking" | PasskeyProviderStatus;
  /** Optional initial manual Step 1 confirmation used in unit tests. */
  readonly initialProviderConfirmed?: boolean;
  /** Optional reactive web provider readiness override used in unit tests. */
  readonly initialWebProviders?: WebPasskeyProvidersState;
  /** Optional Android app install URL override used in unit tests. */
  readonly initialAndroidInstallUrl?: string;
};

/**
 * Generic deep-link passkey setup card for one passkey step of a connector account.
 * Shows a subtle verified indicator once registered, or a gated 3-step setup flow:
 * 1. Blocking prerequisite to enable Jive as the OS passkey provider (OS-verified on Android 14+ /
 *    iOS 17+ / macOS 14+ with automatic foreground re-check and session reporting; reactively gated on web via
 *    `sessions:passkeyProviders` so Steps 2 & 3 unlock automatically as soon as a signed-in device enables Jive).
 * 2. Validated HTTPS deep link + instructions to register the passkey on the provider's 2FA page.
 * 3. "I've added the key" button, which has the connector check the key at its own system (`connectors:completeSetupStep`).
 */
export function ConnectorPasskeySetup({
  organization,
  connectorName,
  connectionId,
  passkeySetup,
  canConnect,
  onVerify,
  initialProviderStatus,
  initialProviderConfirmed,
  initialWebProviders,
  initialAndroidInstallUrl,
}: ConnectorPasskeySetupProps) {
  const platform = currentPlatform();
  const sessionToken = useLiveSession();
  const canCheckStatus = platform !== "web" && passkeyProviderBridge.canCheckProviderStatus;
  const canOpenSettings = platform !== "web" && (
    passkeyProviderBridge.canOpenProviderSettings || typeof Linking.openSettings === "function"
  );

  const [providerStatus, setProviderStatus] = useState<"checking" | PasskeyProviderStatus>(
    () => initialProviderStatus ?? (canCheckStatus ? "checking" : "unavailable"),
  );
  const [manuallyConfirmed, setManuallyConfirmed] = useState(initialProviderConfirmed ?? false);
  const [checkingProvider, setCheckingProvider] = useState(false);
  const [androidInstallLink, setAndroidInstallLink] = useState<string | undefined>(
    () => safeAndroidInstallUrl(initialAndroidInstallUrl),
  );
  const [verifying, setVerifying] = useState(false);
  const [verifiedLocally, setVerifiedLocally] = useState(false);
  const [problem, setProblem] = useState<string>();
  const inFlight = useRef(false);
  const checkSeq = useRef(0);
  useHoldRestart(verifying);

  const effectiveSetup = verifiedLocally ? { ...passkeySetup, verified: true } : passkeySetup;
  const webProvidersRead = useLiveQuery(
    api.sessions.passkeyProviders,
    platform === "web" && canConnect && !effectiveSetup.verified && initialWebProviders === undefined && sessionToken !== undefined
      ? { sessionToken }
      : "skip",
    { cache: false },
  );
  const webProviders: WebPasskeyProvidersState | undefined = platform !== "web"
    ? undefined
    : initialWebProviders !== undefined
      ? initialWebProviders
      : sessionToken === undefined
        ? { status: "loading" }
        : webProvidersRead._tag === "Live" || webProvidersRead._tag === "Saved"
          ? { status: "live", devices: webProvidersRead.data }
          : webProvidersRead._tag === "Failed"
            ? (isSessionEnded(webProvidersRead.error) ? { status: "loading" } : { status: "unavailable" })
            : { status: "loading" };

  const providerGate = resolvePasskeyProviderGate({
    platform,
    canCheckProviderStatus: canCheckStatus,
    canOpenProviderSettings: canOpenSettings,
    status: providerStatus,
    manuallyConfirmed,
    webProviders,
  });
  const view = passkeySetupView({ connectorName, passkeySetup: effectiveSetup, canConnect, providerGate });

  const refreshProviderStatus = useCallback(async () => {
    if (!canCheckStatus) return;
    const seq = ++checkSeq.current;
    setCheckingProvider(true);
    try {
      const next = await passkeyProviderBridge.getProviderStatus();
      if (seq !== checkSeq.current) return;
      setProviderStatus(next);
      if (next === "enabled") setProblem(undefined);
      if (sessionToken !== undefined) {
        void passkeyProviderReporter.reportStatus(sessionToken, next);
      }
    } finally {
      if (seq === checkSeq.current) setCheckingProvider(false);
    }
  }, [canCheckStatus, sessionToken]);

  useEffect(() => {
    if (view.mode !== "setup" || !canCheckStatus) return;
    void refreshProviderStatus();
    const stopForeground = onForeground(() => {
      void refreshProviderStatus();
    });
    return () => {
      checkSeq.current++;
      stopForeground();
    };
  }, [view.mode, canCheckStatus, refreshProviderStatus]);

  useEffect(() => {
    if (view.mode !== "setup" || view.prerequisite.ready || !isAndroidWebBrowser()) return;
    if (androidInstallLink !== undefined) return;
    let active = true;
    void fetchAndroidInstallLink().then(
      (url) => {
        if (active && url !== undefined) setAndroidInstallLink(url);
      },
      () => undefined,
    );
    return () => {
      active = false;
    };
  }, [view.mode, view.mode === "setup" ? view.prerequisite.ready : true, androidInstallLink]);

  if (view.mode === "verified") {
    return (
      <YStack borderBottomWidth={1} borderColor="line-color" px="4" py="3" gap="1">
        <XStack items="center" justify="space-between" flexWrap="wrap" gap="2">
          <Text fontSize={15}>Passkey</Text>
          <TrustedLabel>{view.badge}</TrustedLabel>
        </XStack>
        <Dim>{view.detail}</Dim>
      </YStack>
    );
  }

  if (view.mode === "member-pending") {
    return (
      <YStack borderBottomWidth={1} borderColor="line-color" px="4" py="3" gap="1">
        <XStack items="center" justify="space-between" flexWrap="wrap" gap="2">
          <Text fontSize={15}>Passkey</Text>
          <Dim>{view.status}</Dim>
        </XStack>
        <Dim>{view.detail}</Dim>
      </YStack>
    );
  }

  const openSettings = async () => {
    setProblem(undefined);
    try {
      if (passkeyProviderBridge.canOpenProviderSettings) {
        const opened = await passkeyProviderBridge.openProviderSettings();
        if (opened) return;
      }
      if (typeof Linking.openSettings === "function") {
        await Linking.openSettings();
        return;
      }
      setProblem("Open failed");
    } catch {
      setProblem("Open failed");
    }
  };

  const verify = async () => {
    if (!view.actionsUnlocked || inFlight.current) return;
    inFlight.current = true;
    setVerifying(true);
    setProblem(undefined);
    try {
      const reply = onVerify !== undefined
        ? await onVerify(connectionId)
        : await completePasskeySetup({ organization, connectionId, completion: passkeySetup.completion });
      const outcome = interpretPasskeyVerifyReply(reply);
      if (outcome.verified) {
        setVerifiedLocally(true);
        setProblem(undefined);
      } else {
        setProblem(outcome.error);
      }
    } catch (cause) {
      setProblem(failureOf(cause));
    } finally {
      inFlight.current = false;
      setVerifying(false);
    }
  };

  const setupUrl = view.setupUrl;
  const openLink = setupUrl === undefined ? null : !view.actionsUnlocked
    ? (
      <Actions>
        <ActionButton emphasis="secondary" size="small" disabled onPress={() => undefined}>
          {view.openLabel}
        </ActionButton>
      </Actions>
    )
    : Platform.OS === "web"
      ? (
        <Actions>
          <Value
            self="center"
            render={<a href={setupUrl} target="_blank" rel="noopener noreferrer" />}
            textDecorationLine="underline"
          >
            {view.openLabel}
          </Value>
        </Actions>
      )
      : (
        <Actions>
          <ActionButton
            emphasis="secondary"
            size="small"
            role="link"
            onPress={() => {
              void Linking.openURL(setupUrl).then(
                () => setProblem(undefined),
                () => setProblem("Open failed"),
              );
            }}
          >
            {view.openLabel}
          </ActionButton>
        </Actions>
      );

  const { prerequisite } = view;
  const hasPrerequisiteActions =
    prerequisite.settingsButtonLabel !== undefined
    || prerequisite.showRecheck
    || androidInstallLink !== undefined
    || prerequisite.confirmButtonLabel !== undefined;

  return (
    <YStack borderBottomWidth={1} borderColor="line-color" px="4" py="3">
      <YStack borderWidth={BORDER_WIDTH} borderColor="border-color" rounded={RADIUS_CONTROL} p="3" gap="3">
        <Text fontSize={15} fontWeight={WEIGHT_STRONG}>{view.title}</Text>

        <YStack gap="1-5">
          <XStack items="center" justify="space-between" flexWrap="wrap" gap="2">
            <Text fontSize={14} fontWeight={WEIGHT_STRONG}>{`1. ${prerequisite.title}`}</Text>
            {prerequisite.ready
              ? <TrustedLabel>{prerequisite.statusLabel}</TrustedLabel>
              : <Dim>{prerequisite.statusLabel}</Dim>}
          </XStack>
          {prerequisite.detail === undefined ? null : <Dim>{prerequisite.detail}</Dim>}
          {prerequisite.ready || prerequisite.checking || !hasPrerequisiteActions ? null : (
            <Actions>
              {prerequisite.settingsButtonLabel === undefined ? null : (
                <ActionButton
                  emphasis={prerequisite.confirmButtonLabel === undefined ? "primary" : "secondary"}
                  size="small"
                  onPress={() => void openSettings()}
                >
                  {prerequisite.settingsButtonLabel}
                </ActionButton>
              )}
              {prerequisite.showRecheck ? (
                <ActionButton
                  emphasis="secondary"
                  size="small"
                  disabled={checkingProvider}
                  onPress={() => void refreshProviderStatus()}
                >
                  {checkingProvider ? "Checking…" : "Check again"}
                </ActionButton>
              ) : null}
              {androidInstallLink === undefined ? null : (
                <Value
                  self="center"
                  render={<a href={androidInstallLink} target="_blank" rel="noopener noreferrer" />}
                  textDecorationLine="underline"
                >
                  Install the Jive app
                </Value>
              )}
              {prerequisite.confirmButtonLabel === undefined ? null : (
                <ActionButton
                  emphasis="primary"
                  size="small"
                  onPress={() => {
                    setManuallyConfirmed(true);
                    setProblem(undefined);
                  }}
                >
                  {prerequisite.confirmButtonLabel}
                </ActionButton>
              )}
            </Actions>
          )}
        </YStack>

        <YStack gap="1-5" opacity={view.actionsUnlocked ? 1 : 0.45}>
          <Text fontSize={14} fontWeight={WEIGHT_STRONG}>
            {setupUrl === undefined ? "2. Add a security key" : `2. ${view.openLabel}`}
          </Text>
          {view.instructions === undefined ? null : <Value>{view.instructions}</Value>}
          {view.crossDeviceHint === undefined ? null : <Dim>{view.crossDeviceHint}</Dim>}
          {openLink}
        </YStack>

        <YStack gap="1-5" opacity={view.actionsUnlocked ? 1 : 0.45}>
          <Text fontSize={14} fontWeight={WEIGHT_STRONG}>3. Return here and verify</Text>
          <Actions>
            <ActionButton
              emphasis="primary"
              size="small"
              disabled={!view.actionsUnlocked || verifying}
              onPress={() => void verify()}
            >
              {verifying ? "Checking…" : view.confirmLabel}
            </ActionButton>
          </Actions>
        </YStack>

        {view.signerWarning === undefined ? null : <Dim>{view.signerWarning}</Dim>}
        {problem === undefined ? null : <ErrorText mt="0" text="left">{problem}</ErrorText>}
      </YStack>
    </YStack>
  );
}
