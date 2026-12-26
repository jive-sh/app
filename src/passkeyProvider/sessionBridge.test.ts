import { afterEach, expect, mock, test } from "bun:test";

const keystore = new Map<string, string>();
await mock.module("expo-secure-store", () => ({
  getItemAsync: async (key: string) => keystore.get(key) ?? null,
  setItemAsync: async (key: string, value: string) => { keystore.set(key, value); },
  deleteItemAsync: async (key: string) => { keystore.delete(key); },
}));
await mock.module("react-native-passkeys", () => ({}));

const { forgetCachesIfSignedOut, endSession, rememberSession } = await import("../sessionState");
const { passkeyProviderBridge } = await import("./index");
const { passkeyProviderBridge: webPasskeyProviderBridge } = await import("./index.web");

const expoGlobal = globalThis as { expo?: { modules?: Record<string, unknown> } };
const previousExpo = expoGlobal.expo;

afterEach(() => {
  keystore.clear();
  if (previousExpo === undefined) delete expoGlobal.expo;
  else expoGlobal.expo = previousExpo;
});

test("session lifecycle mirrors sessionToken to JivePasskeyProvider and clears shared storage on sign-out", async () => {
  const syncedSessions: Array<{ token: string; serverUrl: string }> = [];
  let clearCalls = 0;

  expoGlobal.expo = {
    modules: {
      JivePasskeyProvider: {
        async syncSession(token: string, serverUrl: string) {
          syncedSessions.push({ token, serverUrl });
        },
        async syncOrganizations() {},
        async syncPasskeys() {},
        async clearAll() {
          clearCalls++;
        },
        async getProviderState() {
          return { enabled: true, supportsIncrementalUpdates: true };
        },
      },
    },
  };

  expect(passkeyProviderBridge.isSupported).toBe(true);

  await rememberSession("tok-a", Date.now() + 60_000);
  expect(syncedSessions).toHaveLength(1);
  expect(syncedSessions[0]?.token).toBe("tok-a");
  expect(syncedSessions[0]?.serverUrl).toMatch(/^https?:\/\//);
  // First rememberSession clears stale caches from previous/empty session before storing.
  const clearsAfterFirst = clearCalls;

  // Replacing session with a new token clears old shared state then syncs the new token.
  await rememberSession("tok-b", Date.now() + 60_000);
  expect(clearCalls).toBe(clearsAfterFirst + 1);
  expect(syncedSessions).toHaveLength(2);
  expect(syncedSessions[1]?.token).toBe("tok-b");

  // Late endSession for old token must NOT clear the active session.
  await endSession("tok-a");
  expect(clearCalls).toBe(clearsAfterFirst + 1);

  // Signing out active session clears shared Keychain / UserDefaults / EncryptedSharedPreferences.
  await endSession("tok-b");
  expect(clearCalls).toBe(clearsAfterFirst + 2);

  // forgetCachesIfSignedOut also guarantees clean shared storage when signed out.
  await forgetCachesIfSignedOut();
  expect(clearCalls).toBe(clearsAfterFirst + 3);
});

test("provider status & settings bridge handles 0.11.0 native, 0.10.0 OTA fallback, missing module, and web cleanly", async () => {
  // Absent module (0.9.0 or earlier) degrades safely without throwing.
  delete expoGlobal.expo;
  expect(passkeyProviderBridge.isSupported).toBe(false);
  expect(passkeyProviderBridge.canCheckProviderStatus).toBe(false);
  expect(passkeyProviderBridge.canOpenProviderSettings).toBe(false);
  expect(await passkeyProviderBridge.getProviderStatus()).toBe("unavailable");
  expect(await passkeyProviderBridge.openProviderSettings()).toBe(false);

  // 0.10.0 native module: has sync + stub getProviderState, lacks isProviderEnabled / openProviderSettings.
  expoGlobal.expo = {
    modules: {
      JivePasskeyProvider: {
        async syncSession() {},
        async syncOrganizations() {},
        async syncPasskeys() {},
        async clearAll() {},
        async getProviderState() {
          return { enabled: true, supportsIncrementalUpdates: true };
        },
      },
    },
  };
  expect(passkeyProviderBridge.isSupported).toBe(true);
  expect(passkeyProviderBridge.canCheckProviderStatus).toBe(false);
  expect(passkeyProviderBridge.canOpenProviderSettings).toBe(false);
  expect(await passkeyProviderBridge.getProviderStatus()).toBe("unavailable");
  expect(await passkeyProviderBridge.openProviderSettings()).toBe(false);

  // 0.11.0 native module: reports real disabled -> enabled -> unsupported-os states and opens settings.
  let enabled = false;
  let supported = true;
  let openedCount = 0;
  expoGlobal.expo = {
    modules: {
      JivePasskeyProvider: {
        async syncSession() {},
        async syncOrganizations() {},
        async syncPasskeys() {},
        async clearAll() {},
        async getProviderState() {
          return { enabled, supportsIncrementalUpdates: supported, supported };
        },
        async isProviderEnabled() {
          return enabled;
        },
        async openProviderSettings() {
          openedCount++;
          return true;
        },
      },
    },
  };
  expect(passkeyProviderBridge.canCheckProviderStatus).toBe(true);
  expect(passkeyProviderBridge.canOpenProviderSettings).toBe(true);
  expect(await passkeyProviderBridge.getProviderStatus()).toBe("disabled");
  expect(await passkeyProviderBridge.openProviderSettings()).toBe(true);
  expect(openedCount).toBe(1);

  enabled = true;
  expect(await passkeyProviderBridge.getProviderStatus()).toBe("enabled");

  enabled = false;
  supported = false;
  expect(await passkeyProviderBridge.getProviderStatus()).toBe("unsupported-os");

  // Throwing native methods degrade gracefully instead of crashing the UI.
  expoGlobal.expo = {
    modules: {
      JivePasskeyProvider: {
        async syncSession() {},
        async syncOrganizations() {},
        async syncPasskeys() {},
        async clearAll() {},
        async getProviderState() {
          throw new Error("boom");
        },
        async isProviderEnabled() {
          throw new Error("boom");
        },
        async openProviderSettings() {
          throw new Error("boom");
        },
      },
    },
  };
  expect(await passkeyProviderBridge.getProviderStatus()).toBe("unavailable");
  expect(await passkeyProviderBridge.openProviderSettings()).toBe(false);

  // Web bridge is always a clean no-op.
  expect(webPasskeyProviderBridge.isSupported).toBe(false);
  expect(webPasskeyProviderBridge.canCheckProviderStatus).toBe(false);
  expect(webPasskeyProviderBridge.canOpenProviderSettings).toBe(false);
  expect(await webPasskeyProviderBridge.getProviderStatus()).toBe("unavailable");
  expect(await webPasskeyProviderBridge.openProviderSettings()).toBe(false);
});
