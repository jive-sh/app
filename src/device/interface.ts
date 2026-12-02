/**
 * What signing in needs from the platform the app runs on: where the session token is kept, and the passkey
 * ceremonies for relying party `jive.sh`. The website keeps the token in `sessionStorage` and asks the browser
 * (`index.web.ts`); the Android and iOS apps keep it in the platform keystore and ask Credential Manager or
 * AuthenticationServices (`index.ts`). The options and responses are WebAuthn's JSON forms either way, which
 * `@jive-sh/server` verifies the same way.
 */
export interface DeviceCredentials {
  readStoredToken(): Promise<string | undefined>;
  storeToken(token: string): Promise<void>;
  forgetToken(): Promise<void>;
  storeSessionExpiry(expiresAt: number | undefined): Promise<void>;
  /** Creates a passkey from `PublicKeyCredentialCreationOptionsJSON` and returns the registration response JSON. */
  createPasskey(optionsJSON: any): Promise<unknown>;
  /** Asks for a passkey assertion from `PublicKeyCredentialRequestOptionsJSON` and returns the response JSON. */
  usePasskey(optionsJSON: any): Promise<unknown>;
}
