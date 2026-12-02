import * as SecureStore from "expo-secure-store";
import * as Passkeys from "react-native-passkeys";
import type { DeviceCredentials } from "./interface";

const TOKEN_KEY = "jive.session.token";
const EXPIRY_KEY = "jive.session.expiresAt";

/** The platform cancelled or produced nothing: what the page shows as "cancelled". */
function cancelled(): Error {
  const error = new Error("The passkey prompt was closed.");
  error.name = "NotAllowedError";
  return error;
}

/**
 * The Android and iOS apps' credentials. The session token is kept in the platform keystore (`expo-secure-store`).
 * Passkeys come from Credential Manager on Android, which offers the account's `jive.sh` passkeys because jive.sh's
 * `assetlinks.json` grants this app `get_login_creds`; the server accepts the app's `android:apk-key-hash:` origin
 * for the same reason.
 */
export const deviceCredentials: DeviceCredentials = {
  readStoredToken: async () => (await SecureStore.getItemAsync(TOKEN_KEY)) ?? undefined,
  storeToken: (token) => SecureStore.setItemAsync(TOKEN_KEY, token),
  forgetToken: () => SecureStore.deleteItemAsync(TOKEN_KEY),
  storeSessionExpiry: (expiresAt) => expiresAt === undefined
    ? SecureStore.deleteItemAsync(EXPIRY_KEY)
    : SecureStore.setItemAsync(EXPIRY_KEY, String(expiresAt)),
  async createPasskey(optionsJSON) {
    const response = await Passkeys.create(optionsJSON);
    if (response === null) throw cancelled();
    return response;
  },
  async usePasskey(optionsJSON) {
    const response = await Passkeys.get(optionsJSON);
    if (response === null) throw cancelled();
    return response;
  },
};
