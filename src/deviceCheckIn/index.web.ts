import { browserName } from "./browserName";
import type { ThisDevice } from "./interface";
import { isDeviceSecret, secretOfBytes } from "./secret";

const SECRET_KEY = "jive.device.secret";

/** The website: one secret per browser profile, in `localStorage`. A browser that stores nothing sends no check-in. */
export const thisDevice: ThisDevice = {
  kind: "browser",
  osName: browserName(navigator.userAgent),
  async readSecret() {
    const kept = localStorage.getItem(SECRET_KEY);
    if (isDeviceSecret(kept)) return kept;
    const made = secretOfBytes([...crypto.getRandomValues(new Uint8Array(32))]);
    localStorage.setItem(SECRET_KEY, made);
    return made;
  },
  readPushToken: async () => undefined,
};
