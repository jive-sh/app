import { Option } from "effect";
import * as SecureStore from "expo-secure-store";
import { OLD_CACHE_KEY, LEGACY_KEYS, type PreferenceStorage } from "./interface";

export const withLegacyMigration = <A>(migrate: () => Promise<A>): Promise<A> => migrate();

const getItem = async (key: string) => Option.fromNullOr(await SecureStore.getItemAsync(key));

export const preferenceStorage: PreferenceStorage = {
  forgetOldCache: () => SecureStore.deleteItemAsync(OLD_CACHE_KEY),
  async getLegacy() {
    const [maybeAppearance, maybeTheme, maybeTabStyle] = await Promise.all([
      getItem(LEGACY_KEYS.appearance),
      getItem(LEGACY_KEYS.theme),
      getItem(LEGACY_KEYS.tabStyle),
    ]);
    return { maybeAppearance, maybeTheme, maybeTabStyle };
  },
  async forgetLegacy() {
    await Promise.all(Object.values(LEGACY_KEYS).map((key) => SecureStore.deleteItemAsync(key)));
  },
};
