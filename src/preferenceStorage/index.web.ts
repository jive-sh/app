import { CACHE_KEY, LEGACY_KEYS, type PreferenceStorage } from "./interface";

/** A device's old preferences can be shared by several signed-in tabs. Only one tab may consume them. */
export const withLegacyMigration = <A>(migrate: () => Promise<A>): Promise<A> =>
  navigator.locks === undefined ? migrate() : navigator.locks.request("jive.legacyPreferences", migrate);

export const preferenceStorage: PreferenceStorage = {
  async readCache() { try { return sessionStorage.getItem(CACHE_KEY) ?? undefined; } catch { return undefined; } },
  async writeCache(value) { try { sessionStorage.setItem(CACHE_KEY, value); } catch { /* Storage can be unavailable. */ } },
  async forgetCache() { try { sessionStorage.removeItem(CACHE_KEY); } catch { /* Storage can be unavailable. */ } },
  async readLegacy() {
    try {
      return {
        appearance: localStorage.getItem(LEGACY_KEYS.appearance), theme: localStorage.getItem(LEGACY_KEYS.theme), tabStyle: localStorage.getItem(LEGACY_KEYS.tabStyle),
      };
    } catch {
      return { appearance: null, theme: null, tabStyle: null };
    }
  },
  async forgetLegacy() {
    try { for (const key of Object.values(LEGACY_KEYS)) localStorage.removeItem(key); } catch { /* Storage can be unavailable. */ }
  },
};
