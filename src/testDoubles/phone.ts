import { mock } from "bun:test";
import { Option, pipe } from "effect";
import { orAbsent } from "./absent";

/**
 * The phone's native modules, for tests that load the app's own code. A test imports this file first, then the app's
 * modules with `await import`.
 */

/** What the platform's keystore holds. */
export const keystore = new Map<string, string>();
/** The keys whose reading waits, each until its promise is done. */
export const slowKeys = new Map<string, Promise<void>>();
/** The keys whose writing and deleting wait, each until its promise is done. One whose promise fails is refused. */
export const slowWrites = new Map<string, Promise<void>>();
/** How many more times the writing or deleting of a key is refused. */
export const refusedWrites = new Map<string, number>();
const mayWrite = async (key: string) => {
  const maybeWait = Option.fromUndefinedOr(slowWrites.get(key));
  if (Option.isSome(maybeWait)) await maybeWait.value;
  const refusals = Option.getOrElse(Option.fromUndefinedOr(refusedWrites.get(key)), () => 0);
  if (refusals === 0) return;
  refusedWrites.set(key, refusals - 1);
  throw new Error("The keystore refused");
};
await mock.module("expo-secure-store", () => ({
  getItem: (key: string) => orAbsent(Option.fromUndefinedOr(keystore.get(key))),
  setItem(key: string, value: string) {
    keystore.set(key, value);
  },
  getItemAsync: async (key: string) => {
    const maybeWait = Option.fromUndefinedOr(slowKeys.get(key));
    if (Option.isSome(maybeWait)) await maybeWait.value;
    return orAbsent(Option.fromUndefinedOr(keystore.get(key)));
  },
  setItemAsync: async (key: string, value: string) => {
    await mayWrite(key);
    keystore.set(key, value);
  },
  deleteItemAsync: async (key: string) => {
    await mayWrite(key);
    keystore.delete(key);
  },
}));

/** The person at the passkey prompt: what answering it gives, and none when it is closed. */
export interface PasskeyPrompts {
  create: () => Promise<Option.Option<object>>;
  use: () => Promise<Option.Option<object>>;
}
const answered = { create: async () => Option.some({ id: "created" }), use: async () => Option.some({ id: "used" }) } satisfies PasskeyPrompts;
export const passkeyPrompts: PasskeyPrompts = { ...answered };
await mock.module("react-native-passkeys", () => ({
  create: async () => orAbsent(await passkeyPrompts.create()),
  get: async () => orAbsent(await passkeyPrompts.use()),
}));

await mock.module("react-native", () => ({
  Platform: { OS: "android" },
  AppState: { currentState: "active", addEventListener: () => ({ remove() {} }) },
  Linking: { openURL: async () => {} },
}));

/** Whether the phone may show notifications, the push token it then has, and the channels it made or couldn't make. */
export const notifications = { granted: false, token: "ExponentPushToken[fixture]", makesChannels: true, channels: new Set<string>() };
await mock.module("expo-notifications", () => ({
  AndroidImportance: { MAX: 7 },
  setNotificationHandler() {},
  setNotificationChannelAsync: async (name: string) => {
    if (!notifications.makesChannels) throw new Error("The phone couldn't make the channel");
    notifications.channels.add(name);
  },
  requestPermissionsAsync: async () => ({ granted: notifications.granted }),
  getPermissionsAsync: async () => ({ granted: notifications.granted }),
  getExpoPushTokenAsync: async () => ({ data: notifications.token }),
}));
await mock.module("expo-constants", () => ({ default: { expoConfig: { extra: { eas: { projectId: "fixture" } } } } }));
await mock.module("expo-device", () => ({ modelName: "Pixel 10 Pro" }));
await mock.module("expo-updates", () => ({
  isEnabled: false,
  isEmbeddedLaunch: true,
  runtimeVersion: "0.11.0",
  channel: "production",
  updateId: orAbsent(Option.none()),
  createdAt: orAbsent(Option.none()),
  UpdateCheckResultNotAvailableReason: {
    NO_UPDATE_AVAILABLE_ON_SERVER: "noUpdateAvailableOnServer",
    UPDATE_PREVIOUSLY_FAILED: "updatePreviouslyFailed",
    UPDATE_REJECTED_BY_SELECTION_POLICY: "updateRejectedBySelectionPolicy",
    ROLLBACK_REJECTED_BY_SELECTION_POLICY: "rollbackRejectedBySelectionPolicy",
    ROLLBACK_NO_EMBEDDED: "rollbackNoEmbeddedConfiguration",
  },
}));
// Development builds send no crash reports, and neither do tests. Expo's native random UUIDs are the platform's own.
Object.assign(globalThis, { __DEV__: true, expo: { uuidv4: () => crypto.randomUUID() } });

/** Files by path, spelled as Android's module spells addresses: a folder's ends in a slash, and "=" is escaped. */
export const files = new Map<string, string>();
/** Whether the phone deletes files when it is asked to. */
export const fileSystem = { deletes: true };
const spell = (path: string) => "file:///" + path.split("/").map(encodeURIComponent).join("/");
class FakeFile {
  readonly path: string;
  constructor(...parts: ReadonlyArray<string | { readonly path: string }>) {
    this.path = parts
      .map((part) => (typeof part === "string" ? part : part.path))
      .join("/")
      .replace(/\/+/g, "/")
      .replace(/\/$/, "");
  }
  get uri() {
    return spell(this.path);
  }
  get exists() {
    return files.has(this.path);
  }
  textSync() {
    return pipe(
      Option.fromUndefinedOr(files.get(this.path)),
      Option.getOrThrowWith(() => new Error("No such file")),
    );
  }
  create() {
    files.set(this.path, "");
  }
  writeSync(value: string) {
    files.set(this.path, value);
  }
  delete() {
    if (!fileSystem.deletes) throw new Error("The phone couldn't delete it");
    files.delete(this.path);
  }
}
class FakeDirectory extends FakeFile {
  override get uri() {
    return spell(this.path) + "/";
  }
  override get exists() {
    return [...files.keys()].some((path) => path.startsWith(this.path + "/"));
  }
  override delete() {
    if (!fileSystem.deletes) throw new Error("The phone couldn't delete it");
    for (const path of [...files.keys()]) if (path.startsWith(this.path + "/")) files.delete(path);
  }
  list() {
    const children = new Map<string, FakeFile>();
    for (const path of files.keys()) {
      if (!path.startsWith(this.path + "/")) continue;
      const [name = "", ...below] = path.slice(this.path.length + 1).split("/");
      children.set(name, below.length > 0 ? new FakeDirectory(this, name) : new FakeFile(this, name));
    }
    return [...children.values()];
  }
}
await mock.module("expo-file-system", () => ({ File: FakeFile, Directory: FakeDirectory, Paths: { cache: new FakeDirectory("cache") } }));

/** Before each test: nothing stored, nobody asked for anything yet, and every passkey prompt answered. */
export function resetPhone(): void {
  keystore.clear();
  refusedWrites.clear();
  files.clear();
  fileSystem.deletes = true;
  Object.assign(notifications, { granted: false, makesChannels: true });
  notifications.channels.clear();
  Object.assign(passkeyPrompts, answered);
}
