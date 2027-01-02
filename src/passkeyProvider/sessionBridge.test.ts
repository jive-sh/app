import { afterEach, expect, test } from "bun:test";
import { deriveOrgMasterKey } from "../convex/orgSessionToken";
import { Option } from "effect";
import { keystore, resetPhone } from "../testDoubles/phone";

const { CleanupUnfinished, forgetCachesIfSignedOut, endSession, getSessionToken, rememberSession, runForSession } = await import("../sessionState");
const { createPasskeyProviderSync } = await import("./sync");
const { passkeyProviderBridge } = await import("./index");
const { passkeyProviderBridge: webPasskeyProviderBridge } = await import("./index.web");

/** Expo's registry of native modules, as the installed build fills it. */
const install = (modules: Readonly<Record<string, object>>) => Object.assign(globalThis, { expo: { modules } });
const uninstall = () => Reflect.deleteProperty(globalThis, "expo");

afterEach(() => {
  resetPhone();
  uninstall();
});

test("session lifecycle sends only the derived master key to JivePasskeyProvider and clears shared storage on sign-out", async () => {
  const syncedKeys: string[][] = [];
  let clearCalls = 0;

  install({
    JivePasskeyProvider: {
      async syncOrgMasterKey(...args: string[]) {
        syncedKeys.push(args);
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
  });

  expect(passkeyProviderBridge.isSupported).toBe(true);

  await rememberSession("tok-a", Date.now() + 60_000);
  expect(syncedKeys).toEqual([[deriveOrgMasterKey("tok-a")]]);
  // First rememberSession clears stale caches from previous/empty session before storing.
  const clearsAfterFirst = clearCalls;

  // Replacing session with a new token clears old shared state then syncs the new key.
  await rememberSession("tok-b", Date.now() + 60_000);
  expect(clearCalls).toBe(clearsAfterFirst + 1);
  expect(syncedKeys).toEqual([[deriveOrgMasterKey("tok-a")], [deriveOrgMasterKey("tok-b")]]);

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

/** The native module over a store that may not open, and may be slow to take the organizations. */
const installStore = () => {
  const store = { opens: true, key: "", organizations: "", slowly: async () => {} };
  const open = () => {
    if (!store.opens) throw new Error("The store can't be opened");
  };
  install({
    JivePasskeyProvider: {
      async syncOrgMasterKey(key: string) {
        open();
        store.key = key;
      },
      async syncOrganizations(json: string) {
        await store.slowly();
        store.organizations = json;
      },
      async syncPasskeys() {},
      async clearAll() {
        open();
        Object.assign(store, { key: "", organizations: "" });
      },
      async getProviderState() {
        return { enabled: true, supportsIncrementalUpdates: true };
      },
    },
  });
  return store;
};

test("passkey data of a session here that can't be deleted signs out and keeps the next session out until it is deleted", async () => {
  const store = installStore();
  await rememberSession("tok-a", 5);
  expect(store.key).toBe(deriveOrgMasterKey("tok-a"));
  store.opens = false;
  await expect(endSession("tok-a")).rejects.toBeInstanceOf(CleanupUnfinished);
  expect(await getSessionToken()).toEqual(Option.none());
  await expect(forgetCachesIfSignedOut()).rejects.toBeInstanceOf(CleanupUnfinished);
  await expect(rememberSession("tok-b", 6)).rejects.toBeInstanceOf(CleanupUnfinished);

  store.opens = true;
  await forgetCachesIfSignedOut();
  expect(store.key).toBe("");
  await rememberSession("tok-b", 6);
  expect(store.key).toBe(deriveOrgMasterKey("tok-b"));
  await endSession("tok-b");
  expect(keystore.size).toBe(0);
});

test("a store from another phone's backup, which never opens here, keeps nobody from signing in and out", async () => {
  installStore().opens = false;
  await forgetCachesIfSignedOut();
  await rememberSession("tok-a", 5);
  expect(await getSessionToken()).toEqual(Option.some("tok-a"));
  await endSession("tok-a");
  expect(keystore.size).toBe(0);
});

test("a slow sync for a session that ends meanwhile leaves nothing behind", async () => {
  const store = installStore();
  const [asked, answer] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
  store.slowly = () => {
    asked.resolve();
    return answer.promise;
  };
  const sync = createPasskeyProviderSync({
    bridge: passkeyProviderBridge,
    runForSession,
    isOwner: async () => true,
    listOrgPasskeys: async () => [],
  });
  await rememberSession("tok-a", 5);
  const syncing = sync.syncAll({ sessionToken: "tok-a", organizations: [{ name: "acme", maybeServerUrl: Option.some("https://acme.convex.cloud") }] });
  await asked.promise;
  const ending = endSession("tok-a");
  answer.resolve();
  await ending;
  expect((await syncing).aborted).toBe(true);
  expect({ key: store.key, organizations: store.organizations }).toEqual({ key: "", organizations: "" });
});

test("provider status & settings bridge handles native settings, optional methods, missing module, and web cleanly", async () => {
  // Absent module (0.9.0 or earlier) degrades safely without throwing.
  uninstall();
  expect(passkeyProviderBridge.isSupported).toBe(false);
  expect(passkeyProviderBridge.canCheckProviderStatus).toBe(false);
  expect(passkeyProviderBridge.canOpenProviderSettings).toBe(false);
  expect(await passkeyProviderBridge.getProviderStatus()).toBe("unavailable");
  expect(await passkeyProviderBridge.openProviderSettings()).toBe(false);

  // Partial module: has sync + stub getProviderState, lacks isProviderEnabled / openProviderSettings.
  const syncs = {
    async syncOrgMasterKey() {},
    async syncOrganizations() {},
    async syncPasskeys() {},
    async clearAll() {},
  };
  install({
    JivePasskeyProvider: {
      ...syncs,
      async getProviderState() {
        return { enabled: true, supportsIncrementalUpdates: true };
      },
    },
  });
  expect(await passkeyProviderBridge.getProviderState()).toEqual({ enabled: true, supportsIncrementalUpdates: true, maybeSupported: Option.none() });
  expect(passkeyProviderBridge.isSupported).toBe(true);
  expect(passkeyProviderBridge.canCheckProviderStatus).toBe(false);
  expect(passkeyProviderBridge.canOpenProviderSettings).toBe(false);
  expect(await passkeyProviderBridge.getProviderStatus()).toBe("unavailable");
  expect(await passkeyProviderBridge.openProviderSettings()).toBe(false);

  // Full module: reports real disabled -> enabled -> unsupported-os states and opens settings.
  let enabled = false;
  let supported = true;
  let openedCount = 0;
  install({
    JivePasskeyProvider: {
      ...syncs,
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
  });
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
  install({
    JivePasskeyProvider: {
      ...syncs,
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
  });
  expect(await passkeyProviderBridge.getProviderStatus()).toBe("unavailable");
  expect(await passkeyProviderBridge.openProviderSettings()).toBe(false);

  // Web bridge is always a clean no-op.
  expect(webPasskeyProviderBridge.isSupported).toBe(false);
  expect(webPasskeyProviderBridge.canCheckProviderStatus).toBe(false);
  expect(webPasskeyProviderBridge.canOpenProviderSettings).toBe(false);
  expect(await webPasskeyProviderBridge.getProviderStatus()).toBe("unavailable");
  expect(await webPasskeyProviderBridge.openProviderSettings()).toBe(false);
});
