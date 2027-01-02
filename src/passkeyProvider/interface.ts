import type { Option } from "effect";

/**
 * Native bridge for the OS Passkey Provider (iOS 17+ / macOS 14+ AutoFill Credential Provider Extension and
 * Android 14+ CredentialProviderService).
 *
 * The website (`index.web.ts`) is a no-op; the native app (`index.ts`) talks to the local Expo module
 * `JivePasskeyProvider` when present in the installed runtime build.
 */

export interface CachedOrganization {
  readonly name: string;
  readonly convexUrl: string;
}

export interface ProviderPasskeyIdentity {
  readonly organization: string;
  /** Label shown in OS passkey sheets: `Jive (<org>)`. */
  readonly displayName: string;
  readonly rpId: string;
  /** Base64URL credential ID returned by the org server's `keys:*` functions. */
  readonly credentialId: string;
  /** Base64-encoded P-256 SPKI public key. */
  readonly publicKeySpki: string;
  /** Base64URL deterministic user handle (`jive:<org>`). */
  readonly userHandle: string;
  /** Unique identifier stored on `ASPasskeyCredentialIdentity.recordIdentifier` (`<org>:<credentialId>`). */
  readonly recordIdentifier: string;
}

export interface PasskeyProviderState {
  readonly enabled: boolean;
  readonly supportsIncrementalUpdates: boolean;
  /** False on native OS versions that do not support third-party passkey providers (e.g. Android < 14). None on a build that doesn't say. */
  readonly maybeSupported: Option.Option<boolean>;
}

export type PasskeyProviderStatus =
  /** OS confirmed Jive is enabled as a passkey provider. */
  | "enabled"
  /** OS confirmed Jive is not enabled as a passkey provider yet. */
  | "disabled"
  /** Device OS does not support third-party passkey providers (e.g. Android < 14). */
  | "unsupported-os"
  /** Native status detection is unavailable (web browser or older native runtime without real detection). */
  | "unavailable";

export interface PasskeyProviderBridge {
  /** True when the installed native build carries `JivePasskeyProvider`. */
  readonly isSupported: boolean;
  /** True when this runtime exposes real OS-level passkey provider status detection (`isProviderEnabled`). */
  readonly canCheckProviderStatus: boolean;
  /** True when this runtime exposes a native intent/opener for OS passkey provider settings. */
  readonly canOpenProviderSettings: boolean;
  syncOrgMasterKey(orgMasterKey: string): Promise<void>;
  syncOrganizations(organizations: ReadonlyArray<CachedOrganization>): Promise<void>;
  syncPasskeys(identities: ReadonlyArray<ProviderPasskeyIdentity>): Promise<void>;
  /** Deletes all of it. Fails when something a session on this device put there may still be there. */
  clearAll(): Promise<void>;
  getProviderState(): Promise<PasskeyProviderState>;
  getProviderStatus(): Promise<PasskeyProviderStatus>;
  openProviderSettings(): Promise<boolean>;
}
