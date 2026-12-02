export const CACHE_KEY = "jive.accountPreferences";
export const LEGACY_KEYS = { appearance: "jive.appearance", theme: "jive.theme", tabStyle: "jive.tabStyle" } as const;

export interface PreferenceStorage {
  readCache(): Promise<string | undefined>;
  writeCache(value: string): Promise<void>;
  forgetCache(): Promise<void>;
  readLegacy(): Promise<Record<keyof typeof LEGACY_KEYS, string | null>>;
  forgetLegacy(): Promise<void>;
}
