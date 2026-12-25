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
}

export interface PasskeyProviderBridge {
  /** True when the installed native build carries `JivePasskeyProvider`. */
  readonly isSupported: boolean;
  syncSession(input: { readonly sessionToken: string; readonly serverUrl: string }): Promise<void>;
  syncOrganizations(organizations: ReadonlyArray<CachedOrganization>): Promise<void>;
  syncPasskeys(identities: ReadonlyArray<ProviderPasskeyIdentity>): Promise<void>;
  clearAll(): Promise<void>;
  getProviderState(): Promise<PasskeyProviderState>;
}
