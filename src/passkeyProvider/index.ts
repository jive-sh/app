import type { PasskeyProviderBridge, PasskeyProviderState } from "./interface";

interface NativePasskeyProviderModule {
  syncSession(sessionToken: string, serverUrl: string): Promise<void>;
  syncOrganizations(organizationsJson: string): Promise<void>;
  syncPasskeys(identitiesJson: string): Promise<void>;
  clearAll(): Promise<void>;
  getProviderState(): Promise<PasskeyProviderState>;
}

interface ExpoGlobal {
  readonly expo?: {
    readonly modules?: Record<string, unknown>;
  };
}

/**
 * Resolves the local `JivePasskeyProvider` Expo module installed by `modules/passkey-provider` via Expo's JSI module
 * registry (`globalThis.expo.modules`). Returns `null` on older native builds that predate the module and in pure
 * Node/Bun test environments, so over-the-air updates never crash on older runtimes.
 */
function getNativeModule(): NativePasskeyProviderModule | null {
  const candidate = (globalThis as ExpoGlobal).expo?.modules?.JivePasskeyProvider;
  if (typeof candidate !== "object" || candidate === null) return null;
  const mod = candidate as Partial<NativePasskeyProviderModule>;
  if (
    typeof mod.syncSession !== "function"
    || typeof mod.syncOrganizations !== "function"
    || typeof mod.syncPasskeys !== "function"
    || typeof mod.clearAll !== "function"
    || typeof mod.getProviderState !== "function"
  ) {
    return null;
  }
  return mod as NativePasskeyProviderModule;
}

export const passkeyProviderBridge: PasskeyProviderBridge = {
  get isSupported(): boolean {
    return getNativeModule() !== null;
  },
  async syncSession({ sessionToken, serverUrl }) {
    const mod = getNativeModule();
    if (mod === null) return;
    await mod.syncSession(sessionToken, serverUrl);
  },
  async syncOrganizations(organizations) {
    const mod = getNativeModule();
    if (mod === null) return;
    await mod.syncOrganizations(JSON.stringify(organizations));
  },
  async syncPasskeys(identities) {
    const mod = getNativeModule();
    if (mod === null) return;
    await mod.syncPasskeys(JSON.stringify(identities));
  },
  async clearAll() {
    const mod = getNativeModule();
    if (mod === null) return;
    await mod.clearAll();
  },
  async getProviderState() {
    const mod = getNativeModule();
    if (mod === null) return { enabled: false, supportsIncrementalUpdates: false };
    return await mod.getProviderState();
  },
};
