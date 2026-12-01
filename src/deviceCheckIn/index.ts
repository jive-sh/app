import * as Device from "expo-device";
import * as SecureStore from "expo-secure-store";
import { phoneApproval } from "../phoneApproval";
import type { ThisDevice } from "./interface";
import { bytesOfUuids, isDeviceSecret, secretOfBytes } from "./secret";

const SECRET_KEY = "jive.device.secret";

/** Expo's native UUIDs: Java's `UUID.randomUUID()` and iOS's `UUID()`, both from the system's secure random source. */
function randomUuid(): string {
  const native = (globalThis as { expo?: { uuidv4?: () => string } }).expo?.uuidv4;
  if (native === undefined) throw new Error("this app carries no secure random source");
  return native();
}

/** The app: one secret per install, in the platform keystore. */
export const thisDevice: ThisDevice = {
  kind: "phone",
  osName: Device.modelName ?? "Phone",
  async readSecret() {
    const kept = await SecureStore.getItemAsync(SECRET_KEY);
    if (isDeviceSecret(kept)) return kept;
    const made = secretOfBytes(bytesOfUuids(randomUuid));
    await SecureStore.setItemAsync(SECRET_KEY, made);
    return made;
  },
  readPushToken: () => phoneApproval.pushTokenIfAllowed(),
};
