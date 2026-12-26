import { startAuthentication, startRegistration } from "@simplewebauthn/browser";
import { Option } from "effect";
import type { DeviceCredentials } from "./interface";

const TOKEN_KEY = "jive.session.token";
const EXPIRY_KEY = "jive.session.expiresAt";

/**
 * The website's credentials. The session token is kept in `sessionStorage`: it is a bearer credential, so it must
 * not ride along in a cookie, and it should not outlive the tab.
 */
export const deviceCredentials: DeviceCredentials = {
  async getStoredToken() {
    try {
      return Option.fromNullOr(sessionStorage.getItem(TOKEN_KEY));
    } catch {
      // Private browsing and blocked storage throw. Nothing was ever kept there, so nobody is signed in.
      return Option.none();
    }
  },
  async storeToken(token) {
    try {
      sessionStorage.setItem(TOKEN_KEY, token);
    } catch {
      // Not fatal: the session only does not survive a reload.
    }
  },
  async forgetToken() {
    try {
      sessionStorage.removeItem(TOKEN_KEY);
    } catch {
      // Nothing stored.
    }
  },
  async storeSessionExpiry(expiresAt) {
    try {
      sessionStorage.setItem(EXPIRY_KEY, String(expiresAt));
    } catch {
      // An unavailable session store is already treated as signed out.
    }
  },
  async forgetSessionExpiry() {
    try {
      sessionStorage.removeItem(EXPIRY_KEY);
    } catch {
      // Nothing stored.
    }
  },
  createPasskey: (optionsJSON) => startRegistration({ optionsJSON }),
  usePasskey: (optionsJSON) => startAuthentication({ optionsJSON }),
};
