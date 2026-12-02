import { startAuthentication, startRegistration } from "@simplewebauthn/browser";
import type { DeviceCredentials } from "./interface";

const TOKEN_KEY = "jive.session.token";
const EXPIRY_KEY = "jive.session.expiresAt";

/**
 * The website's credentials. The session token is kept in `sessionStorage`: it is a bearer credential, so it must
 * not ride along in a cookie, and it should not outlive the tab.
 */
export const deviceCredentials: DeviceCredentials = {
  async readStoredToken() {
    try {
      return sessionStorage.getItem(TOKEN_KEY) ?? undefined;
    } catch {
      // Private browsing and blocked storage throw rather than returning null.
      return undefined;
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
      if (expiresAt === undefined) sessionStorage.removeItem(EXPIRY_KEY);
      else sessionStorage.setItem(EXPIRY_KEY, String(expiresAt));
    } catch {
      // An unavailable session store is already treated as signed out.
    }
  },
  createPasskey: (optionsJSON) => startRegistration({ optionsJSON }),
  usePasskey: (optionsJSON) => startAuthentication({ optionsJSON }),
};
