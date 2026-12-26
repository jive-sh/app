import { makeFunctionReference } from "./convex/functions";
import type { PasskeyProviderStatus } from "./passkeyProvider/interface";

/**
 * Generic passkey-backed 2FA setup for a connector connection (`connectors:groups` -> `setup`, completed via
 * `connectors:completeSetupStep`). Driven entirely by server-provided metadata so any passkey-backed connector works
 * without system-specific UI code. A server older than jive-abstract-organization 0.36.0 sends one `passkeySetup` and
 * takes `connectors:markPasskeyVerified` instead.
 */

/** How a person's "I've added the key" reaches the server. */
export type SetupCompletion = { readonly _tag: "CompleteStep"; readonly step: string } | { readonly _tag: "MarkVerified" };

export type PasskeySetup = {
  readonly completion: SetupCompletion;
  readonly rpId: string;
  readonly tfaSetupUrl: string | null;
  readonly instructions: string;
  readonly signerConfigured: boolean;
  readonly verified: boolean;
  readonly verifiedAt: number | null;
};

export type PasskeyPlatform = "web" | "android" | "ios" | "macos" | "other";

export type ReadyPasskeyProviderDevice = {
  readonly name?: string;
  readonly osName?: string;
  readonly thisDevice?: boolean;
};

export type WebPasskeyProvidersState =
  | { readonly status: "loading" }
  | { readonly status: "live"; readonly devices: ReadonlyArray<ReadyPasskeyProviderDevice> }
  | { readonly status: "unavailable" };

export type PasskeyProviderGate =
  | { readonly kind: "checking"; readonly scope?: "device" | "account" }
  | { readonly kind: "enabled" }
  | { readonly kind: "web-ready"; readonly deviceName: string | undefined }
  | { readonly kind: "web-blocked" }
  | { readonly kind: "disabled"; readonly platform: Exclude<PasskeyPlatform, "web">; readonly canOpenSettings: boolean }
  | { readonly kind: "unsupported-os"; readonly confirmed: boolean }
  | { readonly kind: "manual"; readonly platform: "web" | "native"; readonly confirmed: boolean; readonly canOpenSettings: boolean };

export type PasskeyProviderStepView = {
  readonly title: "Enable Jive as a passkey provider";
  readonly ready: boolean;
  readonly checking: boolean;
  readonly statusLabel: "✓ Enabled" | "Checking…" | "Required first";
  readonly detail: string | undefined;
  readonly settingsButtonLabel: "Open Passkey Settings" | "Open Settings" | undefined;
  readonly showRecheck: boolean;
  readonly confirmButtonLabel: "I've enabled it" | undefined;
};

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

export const markPasskeyVerifiedRef = makeFunctionReference<
  "mutation",
  { connectionId: string },
  MarkPasskeyVerifiedResult
>("connectors:markPasskeyVerified");

export type CompleteSetupStepResult = { readonly status: "completed" } | { readonly status: "refused"; readonly reason: string };

export const completeSetupStepRef = makeFunctionReference<
  "action",
  { connectionId: string; step: string },
  CompleteSetupStepResult
>("connectors:completeSetupStep");

const VALID_RP_ID = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;

/**
 * Validates a connector's 2FA setup deep link: must be an `https:` URL with no embedded credentials or
 * non-default port whose origin matches `https://${rpId}` exactly.
 */
export function passkeySetupUrl(input: { readonly rpId: string; readonly tfaSetupUrl: string | null }): string | undefined {
  const { rpId, tfaSetupUrl } = input;
  if (tfaSetupUrl === null || tfaSetupUrl === "" || tfaSetupUrl.trim() !== tfaSetupUrl) return undefined;
  if (/[\u0000-\u001f\u007f]/.test(tfaSetupUrl)) return undefined;
  if (!VALID_RP_ID.test(rpId)) return undefined;
  let url: URL;
  try {
    url = new URL(tfaSetupUrl);
  } catch {
    return undefined;
  }
  const expectedOrigin = `https://${rpId.toLowerCase()}`;
  if (url.protocol !== "https:" || url.origin !== expectedOrigin || url.port !== "" || url.username !== "" || url.password !== "") {
    return undefined;
  }
  return url.href;
}

/** Validates an Android app install link read from `/install-links.json` (must be a clean `https:` URL). */
export function safeAndroidInstallUrl(raw: unknown): string | undefined {
  if (typeof raw !== "string" || raw === "" || raw.trim() !== raw) return undefined;
  if (/[\u0000-\u001f\u007f]/.test(raw)) return undefined;
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" || url.username !== "" || url.password !== "") return undefined;
    return url.href;
  } catch {
    return undefined;
  }
}

/** Decodes optional `passkeySetup` metadata from `connectors:groups`, staying backward compatible when omitted. */
export function decodePasskeySetup(raw: unknown): PasskeySetup | undefined {
  if (raw === undefined || raw === null || typeof raw !== "object") return undefined;
  const record = raw as Record<string, unknown>;
  if (
    typeof record.rpId !== "string"
    || (record.tfaSetupUrl !== null && typeof record.tfaSetupUrl !== "string")
    || typeof record.instructions !== "string"
    || typeof record.signerConfigured !== "boolean"
    || typeof record.verified !== "boolean"
    || (record.verifiedAt !== null && typeof record.verifiedAt !== "number")
  ) {
    return undefined;
  }
  return {
    completion: { _tag: "MarkVerified" },
    rpId: record.rpId,
    tfaSetupUrl: record.tfaSetupUrl,
    instructions: record.instructions,
    signerConfigured: record.signerConfigured,
    verified: record.verified,
    verifiedAt: record.verifiedAt,
  };
}

/** One of an account's setup steps (`setup`), or none for a kind of step this app doesn't know. */
function decodeSetupStep(raw: unknown): ReadonlyArray<PasskeySetup> {
  if (typeof raw !== "object" || raw === null) return [];
  const { _tag, step, rpId, instructions, url, signerConfigured, completedAt } = raw as Record<string, unknown>;
  if (_tag !== "OrganizationPasskey" || typeof step !== "string" || typeof rpId !== "string" || typeof instructions !== "string"
    || typeof signerConfigured !== "boolean") return [];
  return [{
    completion: { _tag: "CompleteStep", step },
    rpId,
    tfaSetupUrl: typeof url === "string" ? url : null,
    instructions,
    signerConfigured,
    verified: typeof completedAt === "number",
    verifiedAt: typeof completedAt === "number" ? completedAt : null,
  }];
}

/** The passkey steps of an account, from the server's `setup`, or from an older server's one `passkeySetup`. */
export function decodeAccountSetup(account: { readonly setup?: unknown; readonly passkeySetup?: unknown }): ReadonlyArray<PasskeySetup> {
  if (Array.isArray(account.setup)) return account.setup.flatMap(decodeSetupStep);
  const passkeySetup = decodePasskeySetup(account.passkeySetup);
  return passkeySetup === undefined ? [] : [passkeySetup];
}

/** Picks the best human-readable label for a ready passkey-provider device, or `undefined` when unnamed. */
export function readyPasskeyDeviceLabel(devices: ReadonlyArray<ReadyPasskeyProviderDevice>): string | undefined {
  for (const device of devices) {
    const name = device.name?.trim();
    if (name !== undefined && name !== "") return name;
    const osName = device.osName?.trim();
    if (osName !== undefined && osName !== "") return osName;
  }
  return undefined;
}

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
  readonly webProviders?: WebPasskeyProvidersState;
}): PasskeyProviderGate {
  if (input.platform === "web") {
    const webProviders = input.webProviders;
    if (webProviders === undefined || webProviders.status === "loading") {
      return { kind: "checking", scope: "account" };
    }
    if (webProviders.status === "live") {
      if (webProviders.devices.length >= 1) {
        return { kind: "web-ready", deviceName: readyPasskeyDeviceLabel(webProviders.devices) };
      }
      return { kind: "web-blocked" };
    }
    return { kind: "manual", platform: "web", confirmed: input.manuallyConfirmed, canOpenSettings: false };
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

function nativeDisabledDetail(platform: Exclude<PasskeyPlatform, "web">): string {
  switch (platform) {
    case "android":
      return "Turn on Jive under Passwords, passkeys & accounts, then return here.";
    case "ios":
      return "Turn on Jive under Settings › General › AutoFill & Passwords, then return here.";
    case "macos":
      return "Turn on Jive under System Settings › General › AutoFill & Passwords, then return here.";
    case "other":
      return "Turn on Jive under Passwords & Passkeys settings, then return here.";
  }
}

export function passkeyProviderStepView(gate: PasskeyProviderGate): PasskeyProviderStepView {
  const title = "Enable Jive as a passkey provider" as const;
  switch (gate.kind) {
    case "checking":
      return {
        title,
        ready: false,
        checking: true,
        statusLabel: "Checking…",
        detail: gate.scope === "account"
          ? "Checking whether Jive is enabled as a passkey provider on your devices…"
          : "Checking whether Jive is enabled as a passkey provider on this device…",
        settingsButtonLabel: undefined,
        showRecheck: false,
        confirmButtonLabel: undefined,
      };
    case "enabled":
      return {
        title,
        ready: true,
        checking: false,
        statusLabel: "✓ Enabled",
        detail: undefined,
        settingsButtonLabel: undefined,
        showRecheck: false,
        confirmButtonLabel: undefined,
      };
    case "web-ready":
      return {
        title,
        ready: true,
        checking: false,
        statusLabel: "✓ Enabled",
        detail: gate.deviceName === undefined
          ? "Passkey provider ready on your device"
          : `Passkey provider ready on ${gate.deviceName}`,
        settingsButtonLabel: undefined,
        showRecheck: false,
        confirmButtonLabel: undefined,
      };
    case "web-blocked":
      return {
        title,
        ready: false,
        checking: false,
        statusLabel: "Required first",
        detail: "Install and open the Jive app on a signed-in device, then enable Jive as a passkey provider in its system settings. This step unlocks automatically once enabled.",
        settingsButtonLabel: undefined,
        showRecheck: false,
        confirmButtonLabel: undefined,
      };
    case "disabled":
      return {
        title,
        ready: false,
        checking: false,
        statusLabel: "Required first",
        detail: nativeDisabledDetail(gate.platform),
        settingsButtonLabel: gate.canOpenSettings ? "Open Passkey Settings" : undefined,
        showRecheck: true,
        confirmButtonLabel: undefined,
      };
    case "unsupported-os":
      if (gate.confirmed) {
        return {
          title,
          ready: true,
          checking: false,
          statusLabel: "✓ Enabled",
          detail: undefined,
          settingsButtonLabel: undefined,
          showRecheck: false,
          confirmButtonLabel: undefined,
        };
      }
      return {
        title,
        ready: false,
        checking: false,
        statusLabel: "Required first",
        detail: "This device doesn’t support third-party passkey providers (requires Android 14+, iOS 17+, or macOS 14+). Enable Jive as a passkey provider on another supported device to continue.",
        settingsButtonLabel: undefined,
        showRecheck: false,
        confirmButtonLabel: "I've enabled it",
      };
    case "manual":
      if (gate.confirmed) {
        return {
          title,
          ready: true,
          checking: false,
          statusLabel: "✓ Enabled",
          detail: undefined,
          settingsButtonLabel: undefined,
          showRecheck: false,
          confirmButtonLabel: undefined,
        };
      }
      return {
        title,
        ready: false,
        checking: false,
        statusLabel: "Required first",
        detail: gate.platform === "web"
          ? "Make sure the Jive app is installed and enabled as a passkey provider on your device."
          : "Turn on Jive under your device’s Passwords & Passkeys settings, then confirm below.",
        settingsButtonLabel: gate.platform === "native" && gate.canOpenSettings ? "Open Settings" : undefined,
        showRecheck: false,
        confirmButtonLabel: "I've enabled it",
      };
  }
}

export type PasskeySetupView =
  | {
      readonly mode: "verified";
      readonly badge: "✓ Passkey registered";
      readonly detail: "Automated 2FA ready";
    }
  | {
      readonly mode: "member-pending";
      readonly status: "Not registered";
      readonly detail: "Owners only";
    }
  | {
      readonly mode: "setup";
      readonly title: "Register passkey for automated 2FA";
      readonly prerequisite: PasskeyProviderStepView;
      readonly actionsUnlocked: boolean;
      readonly setupUrl: string | undefined;
      readonly openLabel: string;
      readonly instructions: string | undefined;
      readonly crossDeviceHint: string | undefined;
      readonly signerWarning: string | undefined;
      readonly confirmLabel: "I've added the key";
    };

const DEFAULT_PROVIDER_GATE: PasskeyProviderGate = {
  kind: "web-blocked",
};

/** Pure view-model for `ConnectorPasskeySetup`, driven strictly by `connectorName`, `passkeySetup`, and `providerGate`. */
export function passkeySetupView(input: {
  readonly connectorName: string;
  readonly passkeySetup: PasskeySetup;
  readonly canConnect: boolean;
  readonly providerGate?: PasskeyProviderGate;
}): PasskeySetupView {
  const { connectorName, passkeySetup, canConnect } = input;
  if (passkeySetup.verified) {
    return {
      mode: "verified",
      badge: "✓ Passkey registered",
      detail: "Automated 2FA ready",
    };
  }
  if (!canConnect) {
    return {
      mode: "member-pending",
      status: "Not registered",
      detail: "Owners only",
    };
  }
  const gate = input.providerGate ?? DEFAULT_PROVIDER_GATE;
  const prerequisite = passkeyProviderStepView(gate);
  const trimmedName = connectorName.trim();
  const openLabel = trimmedName === "" ? "Open 2FA settings" : `Open ${trimmedName} 2FA settings`;
  const setupUrl = passkeySetupUrl({ rpId: passkeySetup.rpId, tfaSetupUrl: passkeySetup.tfaSetupUrl });
  const trimmedInstructions = passkeySetup.instructions.trim();
  const crossDeviceHint = gate.kind === "web-ready"
    ? gate.deviceName === undefined
      ? "Pick Jive on your device, or choose “Use a phone or tablet” and scan the QR code from a computer."
      : `Pick Jive on ${gate.deviceName}, or choose “Use a phone or tablet” and scan the QR code from a computer.`
    : undefined;
  return {
    mode: "setup",
    title: "Register passkey for automated 2FA",
    prerequisite,
    actionsUnlocked: prerequisite.ready,
    setupUrl,
    openLabel,
    instructions: trimmedInstructions === "" ? undefined : trimmedInstructions,
    crossDeviceHint,
    signerWarning: passkeySetup.signerConfigured ? undefined : "Passkey signer isn’t configured on this organization’s server yet.",
    confirmLabel: "I've added the key",
  };
}

export type PasskeyMutationClient = {
  action(
    action: typeof completeSetupStepRef,
    args: { connectionId: string; step: string },
  ): Promise<CompleteSetupStepResult>;
  mutation(
    mutation: typeof markPasskeyVerifiedRef,
    args: { connectionId: string },
  ): Promise<MarkPasskeyVerifiedResult>;
};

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
export function interpretPasskeyVerifyReply(
  reply: PasskeyVerifyReply,
): { readonly verified: true } | { readonly verified: false; readonly error: string } {
  if (reply.status !== "refused") return { verified: true };
  const reason = reply.reason.trim();
  return { verified: false, error: reason === "" ? "Passkey not verified" : reason };
}
