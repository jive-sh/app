import * as SecureStore from "expo-secure-store";
import { CACHE_KEY, LEGACY_KEYS, type PreferenceStorage } from "./interface";

export const withLegacyMigration = <A>(migrate: () => Promise<A>): Promise<A> => migrate();

export const preferenceStorage: PreferenceStorage = {
  readCache: async () => (await SecureStore.getItemAsync(CACHE_KEY)) ?? undefined,
  writeCache: (value) => SecureStore.setItemAsync(CACHE_KEY, value),
  forgetCache: () => SecureStore.deleteItemAsync(CACHE_KEY),
  async readLegacy() {
    const [appearance, theme, tabStyle] = await Promise.all([
      SecureStore.getItemAsync(LEGACY_KEYS.appearance), SecureStore.getItemAsync(LEGACY_KEYS.theme), SecureStore.getItemAsync(LEGACY_KEYS.tabStyle),
    ]);
    return { appearance, theme, tabStyle };
  },
  async forgetLegacy() {
    await Promise.all(Object.values(LEGACY_KEYS).map((key) => SecureStore.deleteItemAsync(key)));
  },
};
