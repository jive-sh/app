import { Option } from "effect";
import * as SecureStore from "expo-secure-store";
import * as Passkeys from "react-native-passkeys";
import { AppState, Platform } from "react-native";
import type { DeviceCredentials } from "./interface";
import { answerWhileOpen } from "./passkeyPrompt";

const TOKEN_KEY = "jive.session.token";
const EXPIRY_KEY = "jive.session.expiresAt";

/** The platform cancelled or produced nothing: what the page shows as "cancelled". */
function cancelled(): Error {
  const error = new Error("The passkey prompt was closed.");
  error.name = "NotAllowedError";
  return error;
}

/** An answer given as the prompt closes comes from Android's own process at once, so this only leaves room for a busy phone. */
const ANSWER_MS = 5_000;
/** Only Android's prompt is an activity over the app's own, so only there does being back at the front say that it is gone. */
const answerAtPrompt = <A>(ask: () => Promise<Option.Option<A>>): Promise<Option.Option<A>> =>
  Platform.OS === "android"
    ? answerWhileOpen({
        ask,
        onAppState(listener) {
          const listening = AppState.addEventListener("change", listener);
          return () => listening.remove();
        },
        answerMs: ANSWER_MS,
      })
    : ask();

/**
 * The Android and iOS apps' credentials. The session token is kept in the platform keystore (`expo-secure-store`).
 * Passkeys come from Credential Manager on Android, which offers the account's `jive.sh` passkeys because jive.sh's
 * `assetlinks.json` grants this app `get_login_creds`; the server accepts the app's `android:apk-key-hash:` origin
 * for the same reason.
 */
export const deviceCredentials: DeviceCredentials = {
  getStoredToken: async () => Option.fromNullOr(await SecureStore.getItemAsync(TOKEN_KEY)),
  storeToken: (token) => SecureStore.setItemAsync(TOKEN_KEY, token),
  forgetToken: () => SecureStore.deleteItemAsync(TOKEN_KEY),
  storeSessionExpiry: (expiresAt) => SecureStore.setItemAsync(EXPIRY_KEY, String(expiresAt)),
  forgetSessionExpiry: () => SecureStore.deleteItemAsync(EXPIRY_KEY),
  createPasskey: async (options) => Option.getOrThrowWith(await answerAtPrompt(async () => Option.fromNullOr(await Passkeys.create(options))), cancelled),
  usePasskey: async (options) => Option.getOrThrowWith(await answerAtPrompt(async () => Option.fromNullOr(await Passkeys.get(options))), cancelled),
};
