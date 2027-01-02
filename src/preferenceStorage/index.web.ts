import { Option } from "effect";
import { OLD_CACHE_KEY, LEGACY_KEYS, type PreferenceStorage } from "./interface";

/** The browser's locks between tabs, which it gives only to a secure page. */
const getLocks = () => ("locks" in navigator ? Option.fromNullishOr(navigator.locks) : Option.none());

/** A device's old preferences can be shared by several signed-in tabs. Only one tab may consume them. */
export const withLegacyMigration = <A>(migrate: () => Promise<A>): Promise<A> =>
  Option.match(getLocks(), { onNone: migrate, onSome: (locks) => locks.request("jive.legacyPreferences", migrate) });

const getItem = (key: string) => Option.fromNullOr(localStorage.getItem(key));

export const preferenceStorage: PreferenceStorage = {
  async forgetOldCache() {
    let hasCache = false;
    try {
      hasCache = Option.isSome(Option.fromNullOr(sessionStorage.getItem(OLD_CACHE_KEY)));
    } catch {
      /* Storage can be unavailable. */
    }
    // One that is there and can't be deleted fails the sign-out.
    if (hasCache) sessionStorage.removeItem(OLD_CACHE_KEY);
  },
  async getLegacy() {
    try {
      return { maybeAppearance: getItem(LEGACY_KEYS.appearance), maybeTheme: getItem(LEGACY_KEYS.theme), maybeTabStyle: getItem(LEGACY_KEYS.tabStyle) };
    } catch {
      return { maybeAppearance: Option.none(), maybeTheme: Option.none(), maybeTabStyle: Option.none() };
    }
  },
  async forgetLegacy() {
    try {
      for (const key of Object.values(LEGACY_KEYS)) localStorage.removeItem(key);
    } catch {
      /* Storage can be unavailable. */
    }
  },
};
