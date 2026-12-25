import { afterEach, expect, mock, test } from "bun:test";

const keystore = new Map<string, string>();
await mock.module("expo-secure-store", () => ({
  getItemAsync: async (key: string) => keystore.get(key) ?? null,
  setItemAsync: async (key: string, value: string) => { keystore.set(key, value); },
  deleteItemAsync: async (key: string) => { keystore.delete(key); },
}));
await mock.module("react-native-passkeys", () => ({}));

const { clearPreferencesIfSignedOut, endSession, rememberSession } = await import("../sessionState");
const { passkeyProviderBridge } = await import("./index");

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

  // clearPreferencesIfSignedOut also guarantees clean shared storage when signed out.
  await clearPreferencesIfSignedOut();
  expect(clearCalls).toBe(clearsAfterFirst + 3);
});
