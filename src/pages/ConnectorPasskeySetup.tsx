import { api } from "@jive-sh/server-client";
import { Option, Schema } from "effect";
import { useCallback, useEffect, useRef, useState } from "react";
import { Linking, Platform } from "react-native";
import { useHoldRestart } from "../appUpdate";
import {
  getAndroidInstallUrl,
  interpretPasskeyVerifyReply,
  passkeySetupView,
  resolvePasskeyProviderGate,
  webProvidersOf,
  type FirefoxGate,
  type PasskeyPlatform,
  type PasskeySetup,
} from "../connectorPasskeySetup";
import { onForeground } from "../foreground";
import { FIREFOX_STORE_URL, inAppBrowser, type OutsidePageBrowser } from "../inAppBrowser";
import { useLiveQuery, useSessionToken, whenSignedIn } from "../liveQueries";
import { completePasskeySetup } from "../organizationConnectorsData";
import { passkeyProviderBridge } from "../passkeyProvider";
import type { PasskeyProviderStatus } from "../passkeyProvider/interface";
import { passkeyProviderReporter } from "../passkeyProvider/reporter";
import { formatFailure, userError } from "../problem";
import type { Organization } from "../session";
import { Actions, SmallButton, Text, TrustedLabel, Value } from "../theme/components";
import type { Content } from "../theme/content";
import { drawSome, RowProblem } from "../theme/drawSome";
import { Dim } from "../theme/rows";
import { OUTLINE, RADIUS_CONTROL, WEIGHT_STRONG } from "../theme/shape";
import { XStack, YStack } from "../theme/tamagui";

const INSTALL_LINKS_PATH = "/install-links.json";

function currentPlatform(): PasskeyPlatform {
  if (Platform.OS === "web") return "web";
  if (Platform.OS === "android") return "android";
  if (Platform.OS === "ios") return "ios";
  if (Platform.OS === "macos") return "macos";
  return "other";
}

const isAndroidWebBrowser = (): boolean => Platform.OS === "web" && /Android/i.test(navigator.userAgent);

const readLinks = Schema.decodeUnknownOption(Schema.Struct({ android: Schema.Struct({ url: Schema.String }) }));
/** Where the Android app installs from, none when the website doesn't say. */
async function fetchAndroidInstallLink(): Promise<Option.Option<string>> {
  const response = await fetch(INSTALL_LINKS_PATH, { cache: "no-store" });
  if (!response.ok) return Option.none();
  return Option.flatMap(readLinks(await response.json()), ({ android }) => getAndroidInstallUrl(android.url));
}

interface ConnectorPasskeySetupProps {
  readonly organization: Pick<Organization, "name" | "convexServer">;
  readonly connectorName: string;
  readonly connectionId: string;
  readonly passkeySetup: PasskeySetup;
  readonly canConnect: boolean;
}

/** An outside page, opened by the website in a tab of its own that can't reach back. */
const WebLink = ({ href, children }: { readonly href: string; readonly children: string }) => (
  <Value self="center" render={<a href={href} target="_blank" rel="noopener noreferrer" />} textDecorationLine="underline">
    {children}
  </Value>
);

/** The passkey's state on one line, with nothing to do about it. */
const PasskeyState = ({ state, detail }: { readonly state: Content; readonly detail: string }) => (
  <YStack borderBottomWidth={1} borderColor="line-color" px="4" py="3" gap="1">
    <XStack items="center" justify="space-between" flexWrap="wrap" gap="2">
      <Text fontSize={15}>Passkey</Text>
      {state}
    </XStack>
    <Dim>{detail}</Dim>
  </YStack>
);

/**
 * Generic deep-link passkey setup card for one passkey step of a connector account.
 * Shows a subtle verified indicator once registered, or a gated 3-step setup flow. On Android a step comes first, which
 * numbers the others one later: Firefox 143+, the only browser there whose passkey sheet lists Jive, which the 2FA page
 * opens in as a Custom Tab (re-checked automatically on returning from **Open Play Store**).
 * 1. Blocking prerequisite to enable Jive as the OS passkey provider (OS-verified on Android 14+ /
 *    iOS 17+ / macOS 14+ with automatic foreground re-check and session reporting; reactively gated on web via
 *    `sessions:passkeyProviders` so Steps 2 & 3 unlock automatically as soon as a signed-in device enables Jive).
 * 2. Validated HTTPS deep link + instructions to register the passkey on the provider's 2FA page, opened inside the app.
 * 3. "I've added the key" button, which has the connector check the key at its own system (`connectors:completeSetupStep`).
 */
export function ConnectorPasskeySetup({ organization, connectorName, connectionId, passkeySetup, canConnect }: ConnectorPasskeySetupProps) {
  const platform = currentPlatform();
  const maybeToken = useSessionToken();
  const canCheckStatus = platform !== "web" && passkeyProviderBridge.canCheckProviderStatus;
  const canOpenSettings = platform !== "web";
  const { needsFirefox } = inAppBrowser;

  const [maybeBrowser, setBrowser] = useState(Option.none<OutsidePageBrowser>());
  /** Counts Firefox's checks, so only the newest one's answer is taken. */
  const browserSeq = useRef(0);
  const [providerStatus, setProviderStatus] = useState<"checking" | PasskeyProviderStatus>(canCheckStatus ? "checking" : "unavailable");
  const [manuallyConfirmed, setManuallyConfirmed] = useState(false);
  const [checkingProvider, setCheckingProvider] = useState(false);
  const [maybeInstallUrl, setInstallUrl] = useState(Option.none<string>());
  const [verifying, setVerifying] = useState(false);
  const [verifiedLocally, setVerifiedLocally] = useState(false);
  const [maybeProblem, setProblem] = useState(Option.none<string>());
  const inFlight = useRef(false);
  /** Counts the checks, so only the newest one's answer is taken. */
  const checkSeq = useRef(0);
  const dropChecks = useCallback(() => {
    checkSeq.current++;
  }, []);
  useHoldRestart(verifying);

  const verified = verifiedLocally || passkeySetup.verified;
  const asksForDevices = platform === "web" && canConnect && !verified;
  const webProviders = useLiveQuery(
    api.sessions.passkeyProviders,
    whenSignedIn(
      Option.filter(maybeToken, () => asksForDevices),
      (sessionToken) => ({ sessionToken }),
    ),
    { cache: false },
  );
  const providerGate = resolvePasskeyProviderGate({
    platform,
    canCheckProviderStatus: canCheckStatus,
    canOpenProviderSettings: canOpenSettings,
    status: providerStatus,
    manuallyConfirmed,
    webProviders: webProvidersOf(webProviders),
  });
  const firefoxGate: FirefoxGate = needsFirefox
    ? Option.match(maybeBrowser, { onNone: () => ({ kind: "checking" }), onSome: (browser) => ({ kind: "checked", browser }) })
    : { kind: "not-needed" };
  const view = passkeySetupView({ connectorName, passkeySetup: { ...passkeySetup, verified }, canConnect, providerGate, firefoxGate });
  const isSettingUp = view.mode === "setup";
  const isReady = view.mode === "setup" && view.prerequisite.ready;

  /** Shows what `check` finds of Firefox, unless a newer check has started meanwhile. */
  const takeNewest = useCallback(async (check: () => Promise<OutsidePageBrowser>) => {
    const seq = ++browserSeq.current;
    const next = await check();
    if (seq === browserSeq.current) setBrowser(Option.some(next));
  }, []);
  const refreshBrowser = useCallback(() => takeNewest(() => inAppBrowser.getBrowser()), [takeNewest]);
  const dropBrowserChecks = useCallback(() => {
    browserSeq.current++;
  }, []);

  useEffect(() => {
    if (!isSettingUp || !needsFirefox) return () => {};
    refreshBrowser();
    const stopForeground = onForeground(() => {
      refreshBrowser();
    });
    return () => {
      dropBrowserChecks();
      stopForeground();
    };
  }, [isSettingUp, needsFirefox, refreshBrowser, dropBrowserChecks]);

  const refreshProviderStatus = useCallback(async () => {
    if (!canCheckStatus) return;
    const seq = ++checkSeq.current;
    setCheckingProvider(true);
    try {
      const next = await passkeyProviderBridge.getProviderStatus();
      if (seq !== checkSeq.current) return;
      setProviderStatus(next);
      if (next === "enabled") setProblem(Option.none());
      if (Option.isSome(maybeToken)) passkeyProviderReporter.reportStatus(maybeToken.value, next);
    } finally {
      if (seq === checkSeq.current) setCheckingProvider(false);
    }
  }, [canCheckStatus, maybeToken]);

  useEffect(() => {
    if (!isSettingUp || !canCheckStatus) return () => {};
    refreshProviderStatus();
    const stopForeground = onForeground(() => {
      refreshProviderStatus();
    });
    return () => {
      dropChecks();
      stopForeground();
    };
  }, [isSettingUp, canCheckStatus, refreshProviderStatus, dropChecks]);

  const offersApp = isSettingUp && !isReady && isAndroidWebBrowser() && Option.isNone(maybeInstallUrl);
  useEffect(() => {
    if (!offersApp) return () => {};
    let active = true;
    fetchAndroidInstallLink().then(
      (maybeUrl) => {
        if (active && Option.isSome(maybeUrl)) setInstallUrl(maybeUrl);
      },
      () => {},
    );
    return () => {
      active = false;
    };
  }, [offersApp]);

  if (view.mode === "verified") return <PasskeyState state={<TrustedLabel>{view.badge}</TrustedLabel>} detail={view.detail} />;
  if (view.mode === "member-pending") return <PasskeyState state={<Dim>{view.status}</Dim>} detail={view.detail} />;

  const openSettings = async () => {
    setProblem(Option.none());
    try {
      if (passkeyProviderBridge.canOpenProviderSettings && (await passkeyProviderBridge.openProviderSettings())) return;
      await Linking.openSettings();
    } catch {
      setProblem(
        Option.some(
          userError(
            "Couldn’t open passkey settings.",
            "Your device couldn’t open that settings screen directly.",
            "Open your device’s Settings app and enable Jive under Passwords & Passkeys.",
          ),
        ),
      );
    }
  };

  const verify = async () => {
    if (!view.actionsUnlocked || inFlight.current) return;
    inFlight.current = true;
    setVerifying(true);
    setProblem(Option.none());
    try {
      const outcome = interpretPasskeyVerifyReply(await completePasskeySetup({ organization, connectionId, completion: passkeySetup.completion }));
      if (outcome.verified) setVerifiedLocally(true);
      else setProblem(Option.some(outcome.error));
    } catch (cause) {
      setProblem(Option.some(formatFailure(cause, "Couldn’t verify the passkey.")));
    } finally {
      inFlight.current = false;
      setVerifying(false);
    }
  };

  const openPage = (href: string) => {
    if (!view.actionsUnlocked)
      return (
        <SmallButton emphasis="secondary" disabled onPress={() => {}}>
          {view.openLabel}
        </SmallButton>
      );
    if (Platform.OS === "web") return <WebLink href={href}>{view.openLabel}</WebLink>;
    return (
      <SmallButton
        emphasis="secondary"
        role="link"
        onPress={() => {
          takeNewest(() => inAppBrowser.openOutsidePage(href)).then(
            () => setProblem(Option.none()),
            () =>
              setProblem(
                Option.some(
                  userError(
                    `Couldn’t open ${view.openLabel}.`,
                    "Your device couldn’t open the 2FA page in Firefox.",
                    "Make sure Firefox is installed and enabled, then try again.",
                  ),
                ),
              ),
          );
        }}
      >
        {view.openLabel}
      </SmallButton>
    );
  };

  const { prerequisite, maybeFirefoxStep } = view;
  const { maybeSettingsLabel, maybeConfirmLabel, showRecheck } = prerequisite;
  const hasPrerequisiteActions = showRecheck || [maybeSettingsLabel, maybeInstallUrl, maybeConfirmLabel].some(Option.isSome);
  const opacity = view.actionsUnlocked ? 1 : 0.45;
  /** The provider's step comes after Firefox's where that is shown. */
  const providerStep = Option.isSome(maybeFirefoxStep) ? 2 : 1;

  return (
    <YStack borderBottomWidth={1} borderColor="line-color" px="4" py="3">
      <YStack {...OUTLINE} borderColor="border-color" rounded={RADIUS_CONTROL} p="3" gap="3">
        <Text fontSize={15} fontWeight={WEIGHT_STRONG}>
          {view.title}
        </Text>

        {drawSome(maybeFirefoxStep, (firefox) => (
          <YStack gap="1-5">
            <XStack items="center" justify="space-between" flexWrap="wrap" gap="2">
              <Text fontSize={14} fontWeight={WEIGHT_STRONG}>{`1. ${firefox.title}`}</Text>
              {firefox.ready ? <TrustedLabel>{firefox.statusLabel}</TrustedLabel> : <Dim>{firefox.statusLabel}</Dim>}
            </XStack>
            {drawSome(firefox.maybeDetail, (detail) => (
              <Dim>{detail}</Dim>
            ))}
            {drawSome(firefox.maybeStoreLabel, (label) => (
              <Actions>
                <SmallButton
                  emphasis="primary"
                  role="link"
                  onPress={() => {
                    Linking.openURL(FIREFOX_STORE_URL).then(
                      () => setProblem(Option.none()),
                      () =>
                        setProblem(
                          Option.some(
                            userError(
                              "Couldn’t open Play Store.",
                              "Your device couldn’t launch the store link.",
                              "Open Play Store manually and search for Firefox.",
                            ),
                          ),
                        ),
                    );
                  }}
                >
                  {label}
                </SmallButton>
              </Actions>
            ))}
          </YStack>
        ))}

        <YStack gap="1-5">
          <XStack items="center" justify="space-between" flexWrap="wrap" gap="2">
            <Text fontSize={14} fontWeight={WEIGHT_STRONG}>{`${providerStep}. ${prerequisite.title}`}</Text>
            {prerequisite.ready ? <TrustedLabel>{prerequisite.statusLabel}</TrustedLabel> : <Dim>{prerequisite.statusLabel}</Dim>}
          </XStack>
          {drawSome(prerequisite.maybeDetail, (detail) => (
            <Dim>{detail}</Dim>
          ))}
          {!prerequisite.ready && !prerequisite.checking && hasPrerequisiteActions && (
            <Actions>
              {drawSome(maybeSettingsLabel, (label) => (
                <SmallButton
                  emphasis={Option.isNone(maybeConfirmLabel) ? "primary" : "secondary"}
                  onPress={() => {
                    openSettings();
                  }}
                >
                  {label}
                </SmallButton>
              ))}
              {showRecheck && (
                <SmallButton
                  emphasis="secondary"
                  disabled={checkingProvider}
                  onPress={() => {
                    refreshProviderStatus();
                  }}
                >
                  {checkingProvider ? "Checking…" : "Check again"}
                </SmallButton>
              )}
              {drawSome(maybeInstallUrl, (href) => (
                <WebLink href={href}>Install the Jive app</WebLink>
              ))}
              {drawSome(maybeConfirmLabel, (label) => (
                <SmallButton
                  emphasis="primary"
                  onPress={() => {
                    setManuallyConfirmed(true);
                    setProblem(Option.none());
                  }}
                >
                  {label}
                </SmallButton>
              ))}
            </Actions>
          )}
        </YStack>

        <YStack gap="1-5" opacity={opacity}>
          <Text fontSize={14} fontWeight={WEIGHT_STRONG}>
            {`${providerStep + 1}. ${Option.isNone(view.maybeSetupUrl) ? "Add a security key" : view.openLabel}`}
          </Text>
          {drawSome(view.maybeInstructions, (instructions) => (
            <Value>{instructions}</Value>
          ))}
          {drawSome(view.maybeCrossDeviceHint, (hint) => (
            <Dim>{hint}</Dim>
          ))}
          {drawSome(view.maybeSetupUrl, (href) => (
            <Actions>{openPage(href)}</Actions>
          ))}
        </YStack>

        <YStack gap="1-5" opacity={opacity}>
          <Text fontSize={14} fontWeight={WEIGHT_STRONG}>{`${providerStep + 2}. Return here and verify`}</Text>
          <Actions>
            <SmallButton
              emphasis="primary"
              disabled={!view.actionsUnlocked || verifying}
              onPress={() => {
                verify();
              }}
            >
              {verifying ? "Checking…" : view.confirmLabel}
            </SmallButton>
          </Actions>
        </YStack>

        {drawSome(view.maybeSignerWarning, (warning) => (
          <Dim>{warning}</Dim>
        ))}
        <RowProblem maybeProblem={maybeProblem} />
      </YStack>
    </YStack>
  );
}
