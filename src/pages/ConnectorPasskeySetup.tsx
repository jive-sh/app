import { api } from "@jive-sh/server-client";
import { Effect, Option, pipe, Schema } from "effect";
import { useCallback, useEffect, useRef, useState } from "react";
import { Linking, Platform } from "react-native";
import { useHoldRestart } from "../appUpdate";
import {
  firefoxStepView,
  getAndroidInstallUrl,
  interpretPasskeyVerifyReply,
  nativeDisabledDetail,
  passkeyPageLaunchError,
  passkeyPageUnavailableError,
  passkeyProviderStepView,
  passkeySetupView,
  resolvePasskeyProviderGate,
  webProvidersOf,
  type FirefoxGate,
  type PasskeyPlatform,
  type PasskeyProviderGate,
  type PasskeySetup,
} from "../connectorPasskeySetup";
import { onForeground } from "../foreground";
import { ignore } from "../ignore";
import { FIREFOX_STORE_URL, inAppBrowser, type OutsidePageBrowser } from "../inAppBrowser";
import { useLiveQuery, useSessionToken, whenSignedIn } from "../liveQueries";
import { completePasskeySetup } from "../organizationConnectorsData";
import { passkeyProviderBridge } from "../passkeyProvider";
import type { PasskeyProviderStatus } from "../passkeyProvider/interface";
import { passkeyProviderReporter } from "../passkeyProvider/reporter";
import { formatFailure, userError } from "../problem";
import { readJson } from "../readJson";
import type { Organization } from "../session";
import { Actions, SmallButton, Text, TrustedLabel, Value } from "../theme/components";
import { drawSome, RowProblem } from "../theme/drawSome";
import { Dim } from "../theme/rows";
import { WEIGHT_STRONG } from "../theme/shape";
import { XStack, YStack } from "../theme/tamagui";

const INSTALL_LINKS_PATH = "/install-links.json";
const PLAY_STORE_OPEN_PROBLEM = userError(
  "Couldn’t open Play Store.",
  "Your device couldn’t launch the store link.",
  "Open Play Store manually and search for Firefox.",
);
const settingsProblem = (recoveryAction: string): string =>
  userError("Couldn’t open passkey settings.", "Your device couldn’t open that settings screen directly.", recoveryAction);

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
  const { maybeBody } = await Effect.runPromise(readJson({ url: window.location.origin + INSTALL_LINKS_PATH, cache: "no-store" }));
  return pipe(
    maybeBody,
    Option.flatMap(readLinks),
    Option.flatMap(({ android }) => getAndroidInstallUrl(android.url)),
  );
}

/** An outside page, opened by the website in a tab of its own that can't reach back. */
const WebLink = ({ href, onOpen, children }: { readonly href: string; readonly onOpen: () => void; readonly children: string }) => (
  <Value self="center" render={<a href={href} target="_blank" rel="noopener noreferrer" onClick={onOpen} />} textDecorationLine="underline">
    {children}
  </Value>
);

export interface PasskeyProviderGateState {
  readonly providerGate: PasskeyProviderGate;
  readonly firefoxGate: FirefoxGate;
  readonly ready: boolean;
  readonly maybeSummary: Option.Option<string>;
  readonly maybeInstallUrl: Option.Option<string>;
  readonly checkingProvider: boolean;
  readonly maybeProblem: Option.Option<string>;
  readonly openSettings: () => Promise<void>;
  readonly refreshProviderStatus: () => Promise<void>;
  readonly confirmManual: () => void;
  readonly openPlayStore: () => void;
  readonly takeNewestBrowser: (check: () => Promise<OutsidePageBrowser>) => Promise<OutsidePageBrowser>;
  readonly setBrowserProblem: (maybeError: Option.Option<string>) => void;
}

/**
 * Checks whether this device (or a signed-in device on web) has Jive enabled as a passkey provider, plus Android's
 * Firefox 143+ requirement, while `enabled` is true.
 */
export function usePasskeyProviderGate({ enabled }: { readonly enabled: boolean }): PasskeyProviderGateState {
  const platform = currentPlatform();
  const maybeToken = useSessionToken();
  const canCheckStatus = platform !== "web" && passkeyProviderBridge.canCheckProviderStatus;
  const canOpenSettings = platform !== "web";
  const { needsFirefox } = inAppBrowser;

  const [maybeBrowser, setBrowser] = useState(Option.none<OutsidePageBrowser>());
  const browserSeq = useRef(0);
  const [providerStatus, setProviderStatus] = useState<"checking" | PasskeyProviderStatus>(canCheckStatus ? "checking" : "unavailable");
  const [manuallyConfirmed, setManuallyConfirmed] = useState(false);
  const [checkingProvider, setCheckingProvider] = useState(false);
  const [maybeInstallUrl, setInstallUrl] = useState(Option.none<string>());
  const [maybeProblem, setProblem] = useState(Option.none<string>());
  const [maybeBrowserProblem, setBrowserProblem] = useState(Option.none<string>());
  const checkSeq = useRef(0);
  const dropChecks = useCallback(() => {
    checkSeq.current++;
  }, []);

  const asksForDevices = platform === "web" && enabled;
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

  const prerequisite = passkeyProviderStepView(providerGate);
  const maybeFirefoxStep = firefoxStepView(firefoxGate);
  const ready = prerequisite.ready && Option.match(maybeFirefoxStep, { onNone: () => true, onSome: (step) => step.ready });

  const takeNewestBrowser = useCallback(async (check: () => Promise<OutsidePageBrowser>): Promise<OutsidePageBrowser> => {
    const seq = ++browserSeq.current;
    const next = await check();
    if (seq === browserSeq.current) {
      setBrowser(Option.some(next));
      if (next._tag === "Ready") setBrowserProblem(Option.none());
    }
    return next;
  }, []);
  const refreshBrowser = useCallback(() => takeNewestBrowser(() => inAppBrowser.getBrowser()), [takeNewestBrowser]);
  const dropBrowserChecks = useCallback(() => {
    browserSeq.current++;
  }, []);

  useEffect(() => {
    if (!enabled || !needsFirefox) return () => {};
    refreshBrowser().catch(ignore);
    const stopForeground = onForeground(() => {
      refreshBrowser().catch(ignore);
    });
    return () => {
      dropBrowserChecks();
      stopForeground();
    };
  }, [enabled, needsFirefox, refreshBrowser, dropBrowserChecks]);

  const refreshProviderStatus = useCallback(async () => {
    if (!canCheckStatus) return;
    const seq = ++checkSeq.current;
    setCheckingProvider(true);
    try {
      const next = await passkeyProviderBridge.getProviderStatus();
      if (seq !== checkSeq.current) return;
      setProviderStatus(next);
      if (next === "enabled") setProblem(Option.none());
      if (Option.isSome(maybeToken)) passkeyProviderReporter.reportStatus(maybeToken.value, next).catch(ignore);
    } finally {
      if (seq === checkSeq.current) setCheckingProvider(false);
    }
  }, [canCheckStatus, maybeToken]);

  useEffect(() => {
    if (!enabled || !canCheckStatus) return () => {};
    refreshProviderStatus().catch(ignore);
    const stopForeground = onForeground(() => {
      refreshProviderStatus().catch(ignore);
    });
    return () => {
      dropChecks();
      stopForeground();
    };
  }, [enabled, canCheckStatus, refreshProviderStatus, dropChecks]);

  const offersApp = enabled && !prerequisite.ready && isAndroidWebBrowser() && Option.isNone(maybeInstallUrl);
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

  const openSettings = async () => {
    setProblem(Option.none());
    if (passkeyProviderBridge.canOpenProviderSettings && (await passkeyProviderBridge.openProviderSettings())) return;
    // Jive's own settings, which `Linking` opens, are not where iOS and macOS turn a passkey provider on.
    if (platform === "ios" || platform === "macos") {
      setProblem(Option.some(settingsProblem(nativeDisabledDetail(platform))));
      return;
    }
    try {
      await Linking.openSettings();
    } catch {
      setProblem(Option.some(settingsProblem("Open your device’s Settings app and enable Jive under Passwords & Passkeys.")));
    }
  };

  const openPlayStore = () => {
    const open = async () => {
      try {
        await Linking.openURL(FIREFOX_STORE_URL);
        setProblem(Option.none());
      } catch {
        setProblem(Option.some(PLAY_STORE_OPEN_PROBLEM));
      }
    };
    open().catch(ignore);
  };

  const confirmManual = () => {
    setManuallyConfirmed(true);
    setProblem(Option.none());
  };

  return {
    providerGate,
    firefoxGate,
    ready,
    maybeSummary: prerequisite.maybeSummary,
    maybeInstallUrl,
    checkingProvider,
    maybeProblem: Option.orElse(maybeProblem, () => maybeBrowserProblem),
    openSettings,
    refreshProviderStatus,
    confirmManual,
    openPlayStore,
    takeNewestBrowser,
    setBrowserProblem,
  };
}

/** Flat sibling step: enable Jive as a passkey provider (and Firefox 143+ on Android when required). */
export function PasskeyProviderStep({
  gate,
  cancelLabel,
  onCancel,
}: {
  readonly gate: PasskeyProviderGateState;
  readonly cancelLabel: string;
  readonly onCancel: () => void;
}) {
  const prerequisite = passkeyProviderStepView(gate.providerGate);
  const maybeFirefoxStep = firefoxStepView(gate.firefoxGate);
  const maybePendingFirefox = Option.filter(maybeFirefoxStep, (firefox) => !firefox.ready);
  const { maybeSettingsLabel, maybeConfirmLabel, showRecheck } = prerequisite;
  const hasPrerequisiteActions = showRecheck || [maybeSettingsLabel, gate.maybeInstallUrl, maybeConfirmLabel].some(Option.isSome);
  const StatusLabel = prerequisite.verified ? TrustedLabel : Dim;

  return (
    <YStack gap="2-5">
      {drawSome(maybePendingFirefox, (firefox) => (
        <YStack gap="1-5">
          <XStack items="center" justify="space-between" flexWrap="wrap" gap="2">
            <Text fontSize={13} fontWeight={WEIGHT_STRONG}>
              {firefox.title}
            </Text>
            <Dim fontSize={12}>{firefox.statusLabel}</Dim>
          </XStack>
          {drawSome(firefox.maybeDetail, (detail) => (
            <Dim fontSize={12}>{detail}</Dim>
          ))}
          {drawSome(firefox.maybeStoreLabel, (label) => (
            <Actions>
              <SmallButton emphasis="primary" role="link" onPress={gate.openPlayStore}>
                {label}
              </SmallButton>
            </Actions>
          ))}
        </YStack>
      ))}

      <YStack gap="1-5">
        <XStack items="center" justify="space-between" flexWrap="wrap" gap="2">
          <StatusLabel fontSize={12}>{prerequisite.statusLabel}</StatusLabel>
        </XStack>
        {drawSome(prerequisite.maybeDetail, (detail) => (
          <Dim fontSize={13}>{detail}</Dim>
        ))}
        <Actions>
          {!prerequisite.ready && !prerequisite.checking && hasPrerequisiteActions && (
            <>
              {drawSome(maybeSettingsLabel, (label) => (
                <SmallButton
                  emphasis={Option.isNone(maybeConfirmLabel) ? "primary" : "secondary"}
                  onPress={() => {
                    gate.openSettings().catch(ignore);
                  }}
                >
                  {label}
                </SmallButton>
              ))}
              {showRecheck && (
                <SmallButton
                  emphasis="secondary"
                  disabled={gate.checkingProvider}
                  onPress={() => {
                    gate.refreshProviderStatus().catch(ignore);
                  }}
                >
                  {gate.checkingProvider ? "Checking…" : "Check again"}
                </SmallButton>
              )}
              {drawSome(gate.maybeInstallUrl, (href) => (
                <WebLink href={href} onOpen={() => {}}>
                  Install the Jive app
                </WebLink>
              ))}
              {drawSome(maybeConfirmLabel, (label) => (
                <SmallButton emphasis="primary" onPress={gate.confirmManual}>
                  {label}
                </SmallButton>
              ))}
            </>
          )}
          <SmallButton emphasis="secondary" onPress={onCancel}>
            {cancelLabel}
          </SmallButton>
        </Actions>
      </YStack>

      <RowProblem maybeProblem={gate.maybeProblem} />
    </YStack>
  );
}

/** Flat sibling step: open the connector's 2FA settings and register the organization passkey. */
export function PasskeyRegisterStep({
  connectorName,
  passkeySetup,
  gate,
  maybeFallbackDescription,
  cancelLabel,
  onOpened,
  onNotOpened,
  onCancel,
}: {
  readonly connectorName: string;
  readonly passkeySetup: PasskeySetup;
  readonly gate: PasskeyProviderGateState;
  readonly maybeFallbackDescription: Option.Option<string>;
  readonly cancelLabel: string;
  readonly onOpened: () => void;
  readonly onNotOpened: () => void;
  readonly onCancel: () => void;
}) {
  const [maybeProblem, setProblem] = useState(Option.none<string>());
  const opening = useRef(false);
  const view = passkeySetupView({ connectorName, passkeySetup, providerGate: gate.providerGate, firefoxGate: gate.firefoxGate });
  const maybeInstructions = Option.orElse(view.maybeInstructions, () => maybeFallbackDescription);

  const openOutsidePage = async (href: string) => {
    if (opening.current) return;
    opening.current = true;
    try {
      const browser = await gate.takeNewestBrowser(() => inAppBrowser.openOutsidePage(href));
      const maybeUnavailable = passkeyPageUnavailableError({ connectorName, browser });
      if (Option.isSome(maybeUnavailable)) {
        setProblem(maybeUnavailable);
        gate.setBrowserProblem(maybeUnavailable);
        onNotOpened();
        return;
      }
      setProblem(Option.none());
      gate.setBrowserProblem(Option.none());
      onOpened();
    } catch {
      setProblem(Option.some(passkeyPageLaunchError({ connectorName, platform: currentPlatform(), needsFirefox: inAppBrowser.needsFirefox })));
    } finally {
      opening.current = false;
    }
  };

  const openPage = (href: string) => {
    if (Platform.OS === "web") {
      return (
        <WebLink href={href} onOpen={onOpened}>
          {view.openLabel}
        </WebLink>
      );
    }
    return (
      <SmallButton
        emphasis="primary"
        role="link"
        onPress={() => {
          openOutsidePage(href).catch(ignore);
        }}
      >
        {view.openLabel}
      </SmallButton>
    );
  };

  return (
    <YStack gap="2">
      {drawSome(maybeInstructions, (instructions) => (
        <Value>{instructions}</Value>
      ))}
      {drawSome(view.maybeCrossDeviceHint, (hint) => (
        <Dim fontSize={12}>{hint}</Dim>
      ))}
      {drawSome(view.maybeSignerWarning, (warning) => (
        <Dim fontSize={12}>{warning}</Dim>
      ))}
      <Actions>
        {Option.match(view.maybeSetupUrl, {
          onNone: () => (
            <SmallButton emphasis="primary" onPress={onOpened}>
              Continue
            </SmallButton>
          ),
          onSome: openPage,
        })}
        <SmallButton emphasis="secondary" onPress={onCancel}>
          {cancelLabel}
        </SmallButton>
      </Actions>
      <RowProblem maybeProblem={maybeProblem} />
    </YStack>
  );
}

/** Flat sibling step: ask the organization server to verify the registered passkey. */
export function PasskeyVerifyStep({
  organization,
  connectorName,
  connectionId,
  passkeySetup,
  gate,
  maybeDescription,
  cancelLabel,
  onDone,
  onCancel,
}: {
  readonly organization: Pick<Organization, "name" | "convexServer">;
  readonly connectorName: string;
  readonly connectionId: string;
  readonly passkeySetup: PasskeySetup;
  readonly gate: PasskeyProviderGateState;
  readonly maybeDescription: Option.Option<string>;
  readonly cancelLabel: string;
  readonly onDone: () => void;
  readonly onCancel: () => void;
}) {
  const [verifying, setVerifying] = useState(false);
  const [maybeProblem, setProblem] = useState(Option.none<string>());
  const inFlight = useRef(false);
  useHoldRestart("save", verifying);

  const view = passkeySetupView({ connectorName, passkeySetup, providerGate: gate.providerGate, firefoxGate: gate.firefoxGate });

  const verify = async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setVerifying(true);
    setProblem(Option.none());
    try {
      const outcome = interpretPasskeyVerifyReply(await completePasskeySetup({ organization, connectionId, completion: passkeySetup.completion }));
      if (outcome.verified) onDone();
      else setProblem(Option.some(outcome.error));
    } catch (cause) {
      setProblem(Option.some(formatFailure(cause, "Couldn’t verify the passkey.")));
    } finally {
      inFlight.current = false;
      setVerifying(false);
    }
  };

  return (
    <YStack gap="2">
      {drawSome(maybeDescription, (description) => (
        <Dim fontSize={13}>{description}</Dim>
      ))}
      {drawSome(view.maybeSignerWarning, (warning) => (
        <Dim fontSize={12}>{warning}</Dim>
      ))}
      <Actions>
        <SmallButton
          emphasis="primary"
          disabled={verifying}
          onPress={() => {
            verify().catch(ignore);
          }}
        >
          {verifying ? "Checking…" : view.confirmLabel}
        </SmallButton>
        <SmallButton emphasis="secondary" onPress={onCancel}>
          {cancelLabel}
        </SmallButton>
      </Actions>
      <RowProblem maybeProblem={maybeProblem} />
    </YStack>
  );
}
