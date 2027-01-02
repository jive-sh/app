import { Option, pipe, Predicate, Schema } from "effect";
import * as SecureStore from "expo-secure-store";
import type { PasskeyProviderBridge } from "./interface";

/** The passkey bridge from native runtime 0.13.0 onward. */
const REQUIRED = ["syncOrgMasterKey", "syncOrganizations", "syncPasskeys", "clearAll", "getProviderState"] as const;
/** Added in native runtime 0.11.0, so OTA updates keep running cleanly on 0.10.0 builds. */
type Added = "isProviderEnabled" | "openProviderSettings";
type NativeFunction = (typeof REQUIRED)[number] | Added;

/** A native object's property, read as plain JavaScript reads it: Expo's own objects don't list theirs. */
const getProperty =
  (name: string) =>
  (owner: unknown): Option.Option<unknown> =>
    Predicate.isObject(owner) ? Option.fromNullishOr<unknown>(Reflect.get(owner, name)) : Option.none();
const getFunction = (native: object, name: NativeFunction) => Option.filter(getProperty(name)(native), Predicate.isFunction);
const hasFunction = (native: object, name: NativeFunction): boolean => Option.isSome(getFunction(native, name));

/**
 * Resolves the local `JivePasskeyProvider` Expo module installed by `modules/passkey-provider` via Expo's JSI module
 * registry (`globalThis.expo.modules`). None on older native builds that predate the module and in pure
 * Node/Bun test environments, so over-the-air updates never crash on older runtimes.
 */
const getNativeModule = (): Option.Option<object> =>
  pipe(
    getProperty("expo")(globalThis),
    Option.flatMap(getProperty("modules")),
    Option.flatMap(getProperty("JivePasskeyProvider")),
    Option.filter(Predicate.isObject),
    Option.filter((native) => REQUIRED.every((name) => hasFunction(native, name))),
  );

/** The module, on a build whose module has `name`. */
const getModuleWith = (name: Added) => Option.filter(getNativeModule(), (native) => hasFunction(native, name));

const call = (native: object, name: NativeFunction, args: ReadonlyArray<string>): unknown =>
  pipe(
    getFunction(native, name),
    Option.map((run): unknown => Reflect.apply(run, native, args)),
    Option.getOrThrowWith(() => new Error(`This build's passkey provider has no ${name}`)),
  );

/** Runs `name`, and nothing on a build without the module. */
const run = async (name: NativeFunction, args: ReadonlyArray<string>): Promise<void> => {
  const maybeNative = getNativeModule();
  if (Option.isSome(maybeNative)) await call(maybeNative.value, name, args);
};

/**
 * Kept beside the session token from when a session's key is given to the native module until the module has deleted all
 * it has. Android's backup brings the module's store to another phone, where it can never be opened, and so never be
 * emptied either, but leaves `expo-secure-store` out. Without this mark no session on this phone put anything there, and
 * a store that can't be emptied must not keep anyone from signing in.
 */
const HELD_KEY = "jive.passkeyProvider.held";

const ProviderState = Schema.Struct({
  enabled: Schema.Boolean,
  supportsIncrementalUpdates: Schema.Boolean,
  maybeSupported: Schema.OptionFromOptionalNullOr(Schema.Boolean),
}).pipe(Schema.encodeKeys({ maybeSupported: "supported" }));
const readState = Schema.decodeUnknownSync(ProviderState);

export const passkeyProviderBridge: PasskeyProviderBridge = {
  get isSupported(): boolean {
    return Option.isSome(getNativeModule());
  },
  get canCheckProviderStatus(): boolean {
    return Option.isSome(getModuleWith("isProviderEnabled"));
  },
  get canOpenProviderSettings(): boolean {
    return Option.isSome(getModuleWith("openProviderSettings"));
  },
  async syncOrgMasterKey(orgMasterKey) {
    const maybeNative = getNativeModule();
    if (Option.isNone(maybeNative)) return;
    await call(maybeNative.value, "syncOrgMasterKey", [orgMasterKey]);
    await SecureStore.setItemAsync(HELD_KEY, "yes");
  },
  syncOrganizations: (organizations) => run("syncOrganizations", [JSON.stringify(organizations)]),
  syncPasskeys: (identities) => run("syncPasskeys", [JSON.stringify(identities)]),
  async clearAll() {
    const maybeNative = getNativeModule();
    if (Option.isNone(maybeNative)) return;
    try {
      await call(maybeNative.value, "clearAll", []);
    } catch (cause) {
      if (Option.isSome(Option.fromNullOr(await SecureStore.getItemAsync(HELD_KEY)))) throw cause;
      return;
    }
    await SecureStore.deleteItemAsync(HELD_KEY);
  },
  getProviderState: async () => {
    const maybeNative = getNativeModule();
    if (Option.isNone(maybeNative)) return { enabled: false, supportsIncrementalUpdates: false, maybeSupported: Option.some(false) };
    return readState(await call(maybeNative.value, "getProviderState", []));
  },
  async getProviderStatus() {
    const maybeNative = getModuleWith("isProviderEnabled");
    if (Option.isNone(maybeNative)) return "unavailable";
    try {
      if (await call(maybeNative.value, "isProviderEnabled", [])) return "enabled";
      const { maybeSupported } = readState(await call(maybeNative.value, "getProviderState", []));
      return Option.contains(maybeSupported, false) ? "unsupported-os" : "disabled";
    } catch {
      return "unavailable";
    }
  },
  async openProviderSettings() {
    const maybeNative = getModuleWith("openProviderSettings");
    if (Option.isNone(maybeNative)) return false;
    try {
      return Boolean(await call(maybeNative.value, "openProviderSettings", []));
    } catch {
      return false;
    }
  },
};
