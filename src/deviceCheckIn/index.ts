import { Option } from "effect";
import * as Device from "expo-device";
import * as SecureStore from "expo-secure-store";
import { phoneApproval } from "../phoneApproval";
import { randomUuid } from "../randomUuid";
import type { ThisDevice } from "./interface";
import { bytesOfUuids, getDeviceSecret, secretOfBytes } from "./secret";

const SECRET_KEY = "jive.device.secret";

/** The app: one secret per install, in the platform keystore. */
export const thisDevice: ThisDevice = {
  kind: "phone",
  osName: Option.getOrElse(Option.fromNullOr(Device.modelName), () => "Phone"),
  async readSecret() {
    const maybeKept = getDeviceSecret(Option.fromNullOr(await SecureStore.getItemAsync(SECRET_KEY)));
    if (Option.isSome(maybeKept)) return maybeKept.value;
    const made = secretOfBytes(bytesOfUuids(randomUuid));
    await SecureStore.setItemAsync(SECRET_KEY, made);
    return made;
  },
  getPushToken: () => phoneApproval.getPushTokenIfAllowed(),
};
