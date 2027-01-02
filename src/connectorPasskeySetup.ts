import type { api } from "@jive-sh/server-client";
import { Array as Arr, Data, Match, Option, pipe, Predicate, Schema } from "effect";
import { setupAccountName, type SetupAccount, type SetupStepText } from "./accountSetup";
import { decodeSshKeySetupStep, type SshKeySetup } from "./connectorSshKeySetup";
import { makeFunctionReference, type FunctionReturnType } from "./convex/functions";
import { hasData, type LiveRead } from "./convex/liveRead";
import type { OutsidePageBrowser } from "./inAppBrowser/interface";
import type { PasskeyProviderStatus } from "./passkeyProvider/interface";
import { isSessionEnded, userError } from "./problem";

/**
 * Generic passkey-backed 2FA setup for a connector connection (`connectors:groups` -> `setup`, completed via
 * `connectors:completeSetupStep`). Driven entirely by server-provided metadata so any passkey-backed connector works
 * without system-specific UI code. A server older than jive-abstract-organization 0.36.0 sends one `passkeySetup` and
 * takes `connectors:markPasskeyVerified` instead.
 */

/** How a person's "I've added the key" reaches the server. */
export type SetupCompletion = Data.TaggedEnum<{
  CompleteStep: { readonly step: string };
  MarkVerified: {};
}>;
export const SetupCompletion = Data.taggedEnum<SetupCompletion>();

export interface PasskeySetup {
  readonly _tag: "OrganizationPasskey";
  readonly completion: SetupCompletion;
  readonly rpId: string;
  /** Where the outside system takes the key, as the server sent it. `getPasskeySetupUrl` says whether it may be opened. */
  readonly maybeSetupUrl: Option.Option<string>;
  readonly instructions: string;
  readonly signerConfigured: boolean;
  readonly verified: boolean;
}

/** One setup step of a connected account: either an organization passkey step or an organization SSH key step. */
export type AccountSetupStep = PasskeySetup | SshKeySetup;

export type PasskeyPlatform = "web" | "android" | "ios" | "macos" | "other";

/** One of the account's devices whose passkey provider is on, as Jive's server names it. */
export type ReadyPasskeyProviderDevice = Pick<FunctionReturnType<typeof api.sessions.passkeyProviders>[number], "name" | "osName">;

export type WebPasskeyProvidersState =
  | { readonly status: "loading" }
  | { readonly status: "live"; readonly devices: ReadonlyArray<ReadyPasskeyProviderDevice> }
  | { readonly status: "unavailable" };

/**
 * What the website knows of the account's devices. A session that ended says nothing about them, so it never reads as a
 * server that can't tell, which the person's own word would get past.
 */
export function webProvidersOf(read: LiveRead<ReadonlyArray<ReadyPasskeyProviderDevice>>): WebPasskeyProvidersState {
  if (hasData(read)) return { status: "live", devices: read.data };
  return read._tag === "Failed" && !isSessionEnded(read.error) ? { status: "unavailable" } : { status: "loading" };
}

export type PasskeyProviderGate =
  | { readonly kind: "checking"; readonly scope: "device" | "account" }
  | { readonly kind: "enabled" }
  | { readonly kind: "web-ready"; readonly maybeDeviceName: Option.Option<string> }
  | { readonly kind: "web-blocked" }
  | { readonly kind: "disabled"; readonly platform: Exclude<PasskeyPlatform, "web">; readonly canOpenSettings: boolean }
  | { readonly kind: "unsupported-os"; readonly confirmed: boolean }
  | { readonly kind: "manual"; readonly platform: "web" | "native"; readonly confirmed: boolean; readonly canOpenSettings: boolean };

export interface PasskeyProviderStepView {
  readonly title: "Enable Jive as a passkey provider";
  readonly ready: boolean;
  /** True only when the OS or Jive's server verified the passkey provider; false for manual confirmation. */
  readonly verified: boolean;
  readonly checking: boolean;
  readonly statusLabel: "✓ Enabled" | "Confirmed manually" | "Checking…" | "Required first";
  readonly maybeDetail: Option.Option<string>;
  readonly maybeSummary: Option.Option<string>;
  readonly maybeSettingsLabel: Option.Option<"Open Passkey Settings" | "Open Settings">;
  readonly showRecheck: boolean;
  readonly maybeConfirmLabel: Option.Option<"I've enabled it">;
}

export type MarkPasskeyVerifiedResult =
  | {
      readonly status: "verified";
      readonly connectionId: string;
      readonly account: string;
      readonly passkeyId: string;
      readonly verifiedAt: number;
    }
  | {
      readonly status: "refused";
      readonly reason: string;
    };

export const markPasskeyVerifiedRef = makeFunctionReference<"mutation", { connectionId: string }, MarkPasskeyVerifiedResult>("connectors:markPasskeyVerified");

export type CompleteSetupStepResult = { readonly status: "completed" } | { readonly status: "refused"; readonly reason: string };

export const completeSetupStepRef = makeFunctionReference<"action", { connectionId: string; step: string }, CompleteSetupStepResult>(
  "connectors:completeSetupStep",
);

const VALID_RP_ID = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;

/** The last control character before the space, and the one after the tilde. */
const LAST_CONTROL = 31;
const DELETE = 127;
const isControl = (character: string): boolean => character.charCodeAt(0) <= LAST_CONTROL || character.charCodeAt(0) === DELETE;

/** An `https:` address written cleanly, with no user in it. None for any other text. */
const getCleanUrl = (text: string): Option.Option<URL> =>
  pipe(
    text,
    Option.liftPredicate((address) => address !== "" && address.trim() === address && !Array.from(address).some(isControl)),
    Option.flatMap(Option.liftThrowable((address) => new URL(address))),
    Option.filter((url) => url.protocol === "https:" && url.username === "" && url.password === ""),
  );

/**
 * A connector's 2FA setup deep link: an `https:` URL with no embedded credentials or non-default port whose origin
 * matches `https://${rpId}` exactly. None for any other, which is never opened.
 */
export const getPasskeySetupUrl = ({ rpId, maybeSetupUrl }: Pick<PasskeySetup, "rpId" | "maybeSetupUrl">): Option.Option<string> =>
  pipe(
    maybeSetupUrl,
    Option.filter(() => VALID_RP_ID.test(rpId)),
    Option.flatMap(getCleanUrl),
    Option.filter((url) => url.origin === `https://${rpId.toLowerCase()}` && url.port === ""),
    Option.map((url) => url.href),
  );

/** The Android app's address from `/install-links.json`. None for anything but a clean `https:` URL. */
export const getAndroidInstallUrl = (raw: unknown): Option.Option<string> =>
  pipe(
    raw,
    Option.liftPredicate(Predicate.isString),
    Option.flatMap(getCleanUrl),
    Option.map((url) => url.href),
  );

/** An older server's one `passkeySetup`. */
const OlderSetup = pipe(
  Schema.Struct({
    rpId: Schema.String,
    maybeSetupUrl: Schema.OptionFromNullOr(Schema.String),
    instructions: Schema.String,
    signerConfigured: Schema.Boolean,
    verified: Schema.Boolean,
    maybeVerifiedAt: Schema.OptionFromNullOr(Schema.Number),
  }),
  Schema.encodeKeys({ maybeSetupUrl: "tfaSetupUrl", maybeVerifiedAt: "verifiedAt" }),
);
/** One of an account's setup steps (`setup`). It is done once it says when. */
const SetupStep = pipe(
  Schema.Struct({
    _tag: Schema.Literal("OrganizationPasskey"),
    step: Schema.String,
    rpId: Schema.String,
    instructions: Schema.String,
    signerConfigured: Schema.Boolean,
    maybeUrl: Schema.OptionFromOptionalKey(Schema.Unknown),
    maybeCompletedAt: Schema.OptionFromOptionalKey(Schema.Unknown),
  }),
  Schema.encodeKeys({ maybeUrl: "url", maybeCompletedAt: "completedAt" }),
);
const readOlderSetup = Schema.decodeUnknownOption(OlderSetup);
const readStep = Schema.decodeUnknownOption(SetupStep);
const readList = Schema.decodeUnknownOption(Schema.Array(Schema.Unknown));

const toSetup = ({ step, rpId, instructions, signerConfigured, maybeUrl, maybeCompletedAt }: typeof SetupStep.Type): PasskeySetup => ({
  _tag: "OrganizationPasskey",
  completion: SetupCompletion.CompleteStep({ step }),
  rpId,
  maybeSetupUrl: Option.filter(maybeUrl, Predicate.isString),
  instructions,
  signerConfigured,
  verified: Option.exists(maybeCompletedAt, Predicate.isNumber),
});
const toOlderSetup = ({ rpId, maybeSetupUrl, instructions, signerConfigured, verified }: typeof OlderSetup.Type): PasskeySetup => ({
  _tag: "OrganizationPasskey",
  completion: SetupCompletion.MarkVerified(),
  rpId,
  maybeSetupUrl,
  instructions,
  signerConfigured,
  verified,
});

const decodeKnownStep = (raw: unknown): Option.Option<AccountSetupStep> => Option.orElse(Option.map(readStep(raw), toSetup), () => decodeSshKeySetupStep(raw));

/**
 * The setup steps of an account, from the server's `setup`, or from an older server's one `passkeySetup`. A kind of
 * step this app doesn't know is left out.
 */
export const decodeAccountSetup = ({
  maybeSetup,
  maybePasskeySetup,
}: {
  readonly maybeSetup: Option.Option<unknown>;
  readonly maybePasskeySetup: Option.Option<unknown>;
}): ReadonlyArray<AccountSetupStep> =>
  Option.match(Option.flatMap(maybeSetup, readList), {
    onNone: () => Option.toArray(Option.map(Option.flatMap(maybePasskeySetup, readOlderSetup), toOlderSetup)),
    onSome: (steps) => Arr.getSomes(steps.map(decodeKnownStep)),
  });

const getText = (maybeText: Option.Option<string>) =>
  pipe(
    maybeText,
    Option.map((text) => text.trim()),
    Option.filter((text) => text !== ""),
  );

/** What to call the first ready device that has a name: its own, or else its system's. */
export const getReadyDeviceName = (devices: ReadonlyArray<ReadyPasskeyProviderDevice>): Option.Option<string> =>
  Arr.head(Arr.getSomes(devices.flatMap((device) => [getText(Option.fromUndefinedOr(device.name)), getText(Option.fromUndefinedOr(device.osName))])));

/**
 * Resolves how Step 1 ("Enable Jive as a passkey provider") gates Steps 2 & 3 on the current platform:
 * - Native runtimes with real OS status detection enforce the OS check (`disabled` cannot be bypassed).
 * - Web browsers subscribe reactively to `sessions:passkeyProviders` on `@jive-sh/server`: 0 ready devices
 *   hard-block Steps 2 & 3 with no manual bypass; ≥1 ready device unlocks automatically; unavailable/older servers
 *   fall back to explicit confirmation so users are not dead-ended.
 * - Unsupported OS versions (e.g. Android < 14) and older native builds without status detection require explicit
 *   confirmation ("I've enabled it") so cross-device users are never dead-ended.
 */
export function resolvePasskeyProviderGate(input: {
  readonly platform: PasskeyPlatform;
  readonly canCheckProviderStatus: boolean;
  readonly canOpenProviderSettings: boolean;
  readonly status: "checking" | PasskeyProviderStatus;
  readonly manuallyConfirmed: boolean;
  /** Only the website asks. */
  readonly webProviders: WebPasskeyProvidersState;
}): PasskeyProviderGate {
  if (input.platform === "web") {
    const { webProviders } = input;
    switch (webProviders.status) {
      case "loading":
        return { kind: "checking", scope: "account" };
      case "live":
        return webProviders.devices.length === 0 ? { kind: "web-blocked" } : { kind: "web-ready", maybeDeviceName: getReadyDeviceName(webProviders.devices) };
      case "unavailable":
        return { kind: "manual", platform: "web", confirmed: input.manuallyConfirmed, canOpenSettings: false };
    }
  }
  if (!input.canCheckProviderStatus) {
    return { kind: "manual", platform: "native", confirmed: input.manuallyConfirmed, canOpenSettings: input.canOpenProviderSettings };
  }
  switch (input.status) {
    case "checking":
      return { kind: "checking", scope: "device" };
    case "enabled":
      return { kind: "enabled" };
    case "disabled":
      return { kind: "disabled", platform: input.platform, canOpenSettings: input.canOpenProviderSettings };
    case "unsupported-os":
      return { kind: "unsupported-os", confirmed: input.manuallyConfirmed };
    case "unavailable":
      return { kind: "manual", platform: "native", confirmed: input.manuallyConfirmed, canOpenSettings: input.canOpenProviderSettings };
  }
}

/** Where a person turns Jive on by hand. iOS 18 moved the setting. */
export function nativeDisabledDetail(platform: Exclude<PasskeyPlatform, "web">): string {
  switch (platform) {
    case "android":
      return "Turn on Jive under Passwords, passkeys & accounts, then return here.";
    case "ios":
      return "Turn on Jive under Settings › General › AutoFill & Passwords (on iOS 17, Settings › Passwords › Password Options), then return here.";
    case "macos":
      return "Turn on Jive under System Settings › General › AutoFill & Passwords, then return here.";
    case "other":
      return "Turn on Jive under Passwords & Passkeys settings, then return here.";
  }
}

/** A step that offers nothing to press. */
const PLAIN = {
  title: "Enable Jive as a passkey provider",
  maybeSettingsLabel: Option.none(),
  showRecheck: false,
  maybeConfirmLabel: Option.none(),
} as const;
const CHECKING = { ...PLAIN, ready: false, verified: false, checking: true, statusLabel: "Checking…", maybeSummary: Option.none() } as const;
const REQUIRED = { ...PLAIN, ready: false, verified: false, checking: false, statusLabel: "Required first", maybeSummary: Option.none() } as const;
const ENABLED = { ...PLAIN, ready: true, verified: true, checking: false, statusLabel: "✓ Enabled" } as const;
const MANUAL_CONFIRMED = { ...PLAIN, ready: true, verified: false, checking: false, statusLabel: "Confirmed manually" } as const;

export function passkeyProviderStepView(gate: PasskeyProviderGate): PasskeyProviderStepView {
  switch (gate.kind) {
    case "checking":
      return {
        ...CHECKING,
        maybeDetail: Option.some(`Checking whether Jive is enabled as a passkey provider on ${gate.scope === "account" ? "your devices" : "this device"}…`),
      };
    case "enabled":
      return { ...ENABLED, maybeDetail: Option.none(), maybeSummary: Option.some("Verified on this device") };
    case "web-ready": {
      const summary = `Passkey provider ready on ${Option.getOrElse(gate.maybeDeviceName, () => "your device")}`;
      return { ...ENABLED, maybeDetail: Option.some(summary), maybeSummary: Option.some(summary) };
    }
    case "web-blocked":
      return {
        ...REQUIRED,
        maybeDetail: Option.some(
          "Install and open the Jive app on a signed-in device, then enable Jive as a passkey provider in its system settings. This step unlocks automatically once enabled.",
        ),
      };
    case "disabled":
      return {
        ...REQUIRED,
        maybeDetail: Option.some(nativeDisabledDetail(gate.platform)),
        showRecheck: true,
        maybeSettingsLabel: gate.canOpenSettings ? Option.some("Open Passkey Settings") : Option.none(),
      };
    case "unsupported-os":
      if (gate.confirmed) {
        const summary = "Confirmed on another device (not verified here)";
        return { ...MANUAL_CONFIRMED, maybeDetail: Option.some(summary), maybeSummary: Option.some(summary) };
      }
      return {
        ...REQUIRED,
        maybeConfirmLabel: Option.some("I've enabled it"),
        maybeDetail: Option.some(
          "This device doesn’t support third-party passkey providers (requires Android 14+, iOS 17+, or macOS 14+). Enable Jive as a passkey provider on another supported device to continue.",
        ),
      };
    case "manual":
      if (gate.confirmed) {
        const summary = gate.platform === "web" ? "Confirmed manually (device status unavailable)" : "Confirmed manually (not verified on this device)";
        return { ...MANUAL_CONFIRMED, maybeDetail: Option.some(summary), maybeSummary: Option.some(summary) };
      }
      return {
        ...REQUIRED,
        maybeConfirmLabel: Option.some("I've enabled it"),
        maybeDetail: Option.some(
          gate.platform === "web"
            ? "Make sure the Jive app is installed and enabled as a passkey provider on your device."
            : "Turn on Jive under your device’s Passwords & Passkeys settings, then confirm below.",
        ),
        maybeSettingsLabel: gate.platform === "native" && gate.canOpenSettings ? Option.some("Open Settings") : Option.none(),
      };
  }
}

/** Android opens the 2FA page only in Firefox, so its first step checks Firefox. Elsewhere there is no such step. */
export type FirefoxGate = { readonly kind: "not-needed" } | { readonly kind: "checking" } | { readonly kind: "checked"; readonly browser: OutsidePageBrowser };

export interface FirefoxStepView {
  readonly title: "Install Firefox" | "Update Firefox" | "Turn on Firefox" | "Check Firefox";
  readonly ready: boolean;
  readonly checking: boolean;
  readonly statusLabel: "✓ Installed" | "Checking…" | "Required first" | "Couldn’t check";
  readonly maybeDetail: Option.Option<string>;
  readonly maybeStoreLabel: Option.Option<"Open Play Store">;
}

const FIREFOX_INSTALL: Pick<FirefoxStepView, "title" | "maybeDetail"> = { title: "Install Firefox", maybeDetail: Option.none() };
/** A step that the Play Store finishes. */
const FIREFOX_REQUIRED: Omit<FirefoxStepView, "title" | "maybeDetail"> = {
  ready: false,
  checking: false,
  statusLabel: "Required first",
  maybeStoreLabel: Option.some("Open Play Store"),
};

const firefoxStepOf = (browser: OutsidePageBrowser): FirefoxStepView =>
  pipe(
    Match.value(browser),
    Match.tag("Ready", (): FirefoxStepView => ({
      ...FIREFOX_INSTALL,
      ready: true,
      checking: false,
      statusLabel: "✓ Installed",
      maybeStoreLabel: Option.none(),
    })),
    Match.tag("FirefoxMissing", (): FirefoxStepView => ({ ...FIREFOX_INSTALL, ...FIREFOX_REQUIRED })),
    Match.tag("FirefoxTooOld", ({ version, minimumMajorVersion }): FirefoxStepView => ({
      ...FIREFOX_REQUIRED,
      title: "Update Firefox",
      maybeDetail: Option.some(`Installed ${version} · Needs ${minimumMajorVersion}+`),
    })),
    Match.tag("FirefoxTurnedOff", (): FirefoxStepView => ({ ...FIREFOX_REQUIRED, title: "Turn on Firefox", maybeDetail: Option.none() })),
    Match.tag("FirefoxUnchecked", (): FirefoxStepView => ({
      ...FIREFOX_REQUIRED,
      title: "Check Firefox",
      statusLabel: "Couldn’t check",
      maybeDetail: Option.some("Couldn’t check whether Firefox is installed on this device. Open Play Store to install or update Firefox, then return here."),
    })),
    Match.exhaustive,
  );

export function firefoxStepView(gate: FirefoxGate): Option.Option<FirefoxStepView> {
  switch (gate.kind) {
    case "not-needed":
      return Option.none();
    case "checking":
      return Option.some({ ...FIREFOX_INSTALL, ready: false, checking: true, statusLabel: "Checking…", maybeStoreLabel: Option.none() });
    case "checked":
      return Option.some(firefoxStepOf(gate.browser));
  }
}

/** The organization's server then answers the system's security key prompt itself, which otherwise waits for a person. */
export const passkeyStepText = (account: SetupAccount): SetupStepText => ({
  name: "Add the passkey",
  purpose: `Lets ${account.organizationName} pass ${account.connectorName}’s security key checks as ${setupAccountName(account)}.`,
  doneDetail: "Passkey registered. Automated 2FA ready",
});

export interface PasskeySetupView {
  /** Android's step before the provider's: Firefox, the only browser the 2FA page opens in there. */
  readonly maybeFirefoxStep: Option.Option<FirefoxStepView>;
  readonly prerequisite: PasskeyProviderStepView;
  readonly actionsUnlocked: boolean;
  readonly maybeSetupUrl: Option.Option<string>;
  readonly openLabel: string;
  readonly maybeInstructions: Option.Option<string>;
  readonly maybeCrossDeviceHint: Option.Option<string>;
  readonly maybeSignerWarning: Option.Option<string>;
  readonly confirmLabel: "I've added the key";
}

const passkeySettingsPageTitle = (connectorName: string): string => {
  const trimmedName = connectorName.trim();
  return trimmedName === "" ? "2FA settings" : `${trimmedName} 2FA settings`;
};

/**
 * Plain-language recovery message when the 2FA page couldn’t open because Android’s Firefox browser wasn’t ready at
 * launch. Returns `None` when `browser` is `Ready`.
 */
export function passkeyPageUnavailableError({
  connectorName,
  browser,
}: {
  readonly connectorName: string;
  readonly browser: OutsidePageBrowser;
}): Option.Option<string> {
  const whatFailed = `Couldn’t open ${passkeySettingsPageTitle(connectorName)}.`;
  return pipe(
    Match.value(browser),
    Match.tag("Ready", () => Option.none<string>()),
    Match.tag("FirefoxMissing", () =>
      Option.some(
        userError(
          whatFailed,
          "Firefox isn’t installed on this device, and Jive needs Firefox to show your passkeys on Android.",
          "Install Firefox from Play Store, return here, and try again.",
        ),
      ),
    ),
    Match.tag("FirefoxTurnedOff", () =>
      Option.some(
        userError(
          whatFailed,
          "Firefox is turned off on this device, so Android couldn’t open the 2FA page in it.",
          "Enable Firefox in Play Store or your device’s Apps settings, return here, and try again.",
        ),
      ),
    ),
    Match.tag("FirefoxTooOld", ({ version, minimumMajorVersion }) =>
      Option.some(
        userError(
          whatFailed,
          `Firefox ${version} is too old to show Jive’s passkeys (needs ${minimumMajorVersion}+).`,
          "Update Firefox from Play Store, return here, and try again.",
        ),
      ),
    ),
    Match.tag("FirefoxUnchecked", () =>
      Option.some(
        userError(
          whatFailed,
          "Couldn’t check whether Firefox is installed and ready on this device.",
          "Open Play Store to install or update Firefox, return here, and try again.",
        ),
      ),
    ),
    Match.exhaustive,
  );
}

/**
 * Plain-language recovery message when launching the 2FA page throws. Matches the browser each platform actually uses:
 * Firefox on Android, Safari on iOS, and the system browser elsewhere.
 */
export function passkeyPageLaunchError({
  connectorName,
  platform,
  needsFirefox,
}: {
  readonly connectorName: string;
  readonly platform: PasskeyPlatform;
  readonly needsFirefox: boolean;
}): string {
  const whatFailed = `Couldn’t open ${passkeySettingsPageTitle(connectorName)}.`;
  if (needsFirefox) {
    return userError(whatFailed, "Your device couldn’t open the 2FA page in Firefox.", "Make sure Firefox is installed and enabled, then try again.");
  }
  if (platform === "ios") {
    return userError(
      whatFailed,
      "Safari couldn’t open the 2FA page on this device.",
      "Check that Safari isn’t restricted in Screen Time settings, then try again.",
    );
  }
  return userError(whatFailed, "Your device couldn’t open the 2FA page in a browser.", "Check your browser settings and try again.");
}

/**
 * What `ConnectorPasskeySetup` shows an owner while the step is to do, driven strictly by `connectorName`, `passkeySetup`,
 * `providerGate` and `firefoxGate`.
 */
export function passkeySetupView({
  connectorName,
  passkeySetup,
  providerGate,
  firefoxGate,
}: {
  readonly connectorName: string;
  readonly passkeySetup: PasskeySetup;
  readonly providerGate: PasskeyProviderGate;
  readonly firefoxGate: FirefoxGate;
}): PasskeySetupView {
  const maybeFirefoxStep = firefoxStepView(firefoxGate);
  const prerequisite = passkeyProviderStepView(providerGate);
  return {
    maybeFirefoxStep,
    prerequisite,
    actionsUnlocked: prerequisite.ready && Option.match(maybeFirefoxStep, { onNone: () => true, onSome: (step) => step.ready }),
    maybeSetupUrl: getPasskeySetupUrl(passkeySetup),
    openLabel: `Open ${passkeySettingsPageTitle(connectorName)}`,
    maybeInstructions: getText(Option.some(passkeySetup.instructions)),
    maybeCrossDeviceHint:
      providerGate.kind === "web-ready"
        ? Option.some(
            `Pick Jive on ${Option.getOrElse(providerGate.maybeDeviceName, () => "your device")}, or choose “Use a phone or tablet” and scan the QR code from a computer.`,
          )
        : Option.none(),
    maybeSignerWarning: passkeySetup.signerConfigured ? Option.none() : Option.some("Passkey signer isn’t configured on this organization’s server yet."),
    confirmLabel: "I've added the key",
  };
}

export interface PasskeyMutationClient {
  action(action: typeof completeSetupStepRef, args: { connectionId: string; step: string }): Promise<CompleteSetupStepResult>;
  mutation(mutation: typeof markPasskeyVerifiedRef, args: { connectionId: string }): Promise<MarkPasskeyVerifiedResult>;
}

/** What either server answers "I've added the key" with. */
export type PasskeyVerifyReply = MarkPasskeyVerifiedResult | CompleteSetupStepResult;

export async function completePasskeySetupOnClient(
  client: PasskeyMutationClient,
  input: { readonly connectionId: string; readonly completion: SetupCompletion },
): Promise<PasskeyVerifyReply> {
  const { connectionId, completion } = input;
  return completion._tag === "CompleteStep"
    ? await client.action(completeSetupStepRef, { connectionId, step: completion.step })
    : await client.mutation(markPasskeyVerifiedRef, { connectionId });
}

/** Interprets the server's reply for UI state updates. */
export function interpretPasskeyVerifyReply(reply: PasskeyVerifyReply): { readonly verified: true } | { readonly verified: false; readonly error: string } {
  if (reply.status !== "refused") return { verified: true };
  const reason = reply.reason.trim();
  const why = reason === "" ? "This organization’s server didn’t find a registered passkey for this account yet." : reason;
  return {
    verified: false,
    error: userError("Couldn’t verify the passkey.", why, "Add the passkey in the 2FA settings above, then tap “I've added the key” again."),
  };
}
