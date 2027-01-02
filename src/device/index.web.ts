import { startAuthentication, startRegistration } from "@simplewebauthn/browser";
import { Option } from "effect";
import { Problem } from "../problem";
import type { DeviceCredentials } from "./interface";

const TOKEN_KEY = "jive.session.token";
const EXPIRY_KEY = "jive.session.expiresAt";

const storageRefused = () =>
  new Problem({ why: "Your browser no longer lets Jive use its storage.", recoveryAction: "Allow it again and retry, or close this tab to sign out." });

/**
 * The website's credentials. The session token is kept in `sessionStorage`: it is a bearer credential, so it must
 * not ride along in a cookie, and it should not outlive the tab. A browser may block storage, as in private browsing. Where
 * nothing was ever kept, nobody is signed in and there is nothing to delete. Once something was, a browser that won't read
 * or delete it fails the call, since the token may still be there.
 */
export function createBrowserCredentials(): DeviceCredentials {
  /** Whether this page has read a value from the storage or kept one there. */
  let hasKept = false;
  const forget = (key: string) => {
    try {
      sessionStorage.removeItem(key);
    } catch {
      if (hasKept) throw storageRefused();
    }
  };
  const keep = (key: string, value: string) => {
    try {
      sessionStorage.setItem(key, value);
      hasKept = true;
    } catch {
      // Not fatal: the session only does not survive a reload. But an older value must not stand for it.
      forget(key);
    }
  };
  return {
    async getStoredToken() {
      try {
        const maybeToken = Option.fromNullOr(sessionStorage.getItem(TOKEN_KEY));
        if (Option.isSome(maybeToken)) hasKept = true;
        return maybeToken;
      } catch {
        if (hasKept) throw storageRefused();
        return Option.none();
      }
    },
    storeToken: async (token) => keep(TOKEN_KEY, token),
    forgetToken: async () => forget(TOKEN_KEY),
    storeSessionExpiry: async (expiresAt) => keep(EXPIRY_KEY, String(expiresAt)),
    forgetSessionExpiry: async () => forget(EXPIRY_KEY),
    createPasskey: (optionsJSON) => startRegistration({ optionsJSON }),
    usePasskey: (optionsJSON) => startAuthentication({ optionsJSON }),
  };
}

export const deviceCredentials = createBrowserCredentials();
