import type { StoredPreferences } from "../preferences";

/** Where earlier versions kept a copy of the account's preferences. `liveData/` keeps it now. */
export const OLD_CACHE_KEY = "jive.accountPreferences";
export const LEGACY_KEYS = { appearance: "jive.appearance", theme: "jive.theme", tabStyle: "jive.tabStyle" } as const;

export interface PreferenceStorage {
  forgetOldCache(): Promise<void>;
  getLegacy(): Promise<StoredPreferences>;
  forgetLegacy(): Promise<void>;
}
