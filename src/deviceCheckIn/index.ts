import { Option, pipe, Predicate } from "effect";
import * as Device from "expo-device";
import * as SecureStore from "expo-secure-store";
import { phoneApproval } from "../phoneApproval";
import type { ThisDevice } from "./interface";
import { bytesOfUuids, getDeviceSecret, secretOfBytes } from "./secret";

const SECRET_KEY = "jive.device.secret";

const isRandomSource = (source: unknown): source is () => string => Predicate.isFunction(source);

/** Expo's native UUIDs: Java's `UUID.randomUUID()` and iOS's `UUID()`, both from the system's secure random source. */
const randomUuid = (): string =>
  pipe(
    Option.liftPredicate(Predicate.isObject)(Reflect.get(globalThis, "expo")),
    Option.map((expo): unknown => Reflect.get(expo, "uuidv4")),
    Option.filter(isRandomSource),
    Option.getOrThrowWith(() => new Error("this app carries no secure random source")),
  )();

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
