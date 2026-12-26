import { Option } from "effect";
import { browserName } from "./browserName";
import type { ThisDevice } from "./interface";
import { getDeviceSecret, secretOfBytes } from "./secret";

const SECRET_KEY = "jive.device.secret";

/** The website: one secret per browser profile, in `localStorage`. A browser that stores nothing sends no check-in. */
export const thisDevice: ThisDevice = {
  kind: "browser",
  osName: browserName(navigator.userAgent),
  async readSecret() {
    const maybeKept = getDeviceSecret(Option.fromNullOr(localStorage.getItem(SECRET_KEY)));
    if (Option.isSome(maybeKept)) return maybeKept.value;
    const made = secretOfBytes([...crypto.getRandomValues(new Uint8Array(32))]);
    localStorage.setItem(SECRET_KEY, made);
    return made;
  },
  getPushToken: async () => Option.none(),
};
