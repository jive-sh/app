import { afterEach, expect, test } from "bun:test";
import { deriveOrgMasterKey } from "../convex/orgSessionToken";
import { Option } from "effect";
import { resetPhone } from "../testDoubles/phone";

const { forgetCachesIfSignedOut, endSession, rememberSession } = await import("../sessionState");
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
