import { Effect, Layer, Option } from "effect";
import { KeyValueStore, KeyValueStoreError, makeStringOnly } from "effect/persistence/KeyValueStore";
import { Directory, File, Paths } from "expo-file-system";

/**
 * The app's store: one file per key in Jive's private cache folder, which no other app can read, Android's backup
 * leaves out and the system may empty when storage runs low. Every call is synchronous, so a saved copy is there the
 * first time a page is drawn. A key is a path of file-safe names, and a prefix names a folder.
 */

const attempt = <A>(method: string, run: () => A) =>
  Effect.try({ try: run, catch: (cause) => new KeyValueStoreError({ method, message: "The device's storage failed", cause }) });

const filesIn = (folder: Directory): ReadonlyArray<File> =>
  folder.exists ? folder.list().flatMap((entry) => entry instanceof Directory ? filesIn(entry) : [entry]) : [];

export const deviceStore = Layer.succeed(KeyValueStore, makeStringOnly({
  get: (key) => attempt("get", () => {
    const file = new File(Paths.cache, key);
    // Effect's KeyValueStore wants a missing value this way.
    return Option.getOrUndefined(file.exists ? Option.some(file.textSync()) : Option.none());
  }),
  set: (key, value) => attempt("set", () => {
    const file = new File(Paths.cache, key);
    file.create({ intermediates: true, overwrite: true });
    file.writeSync(value);
  }),
  remove: (key) => attempt("remove", () => {
    const file = new File(Paths.cache, key);
    if (file.exists) file.delete();
  }),
  clearPrefix: (prefix) => attempt("clearPrefix", () => {
    const folder = new Directory(Paths.cache, prefix);
    if (folder.exists) folder.delete();
  }),
  // The cache folder is shared with Android and Expo, so only a prefix of it may be listed or cleared.
  clear: Effect.fail(new KeyValueStoreError({ method: "clear", message: "Clear a prefix instead" })),
  keys: attempt("keys", () => filesIn(Paths.cache).map(({ uri }) => uri.slice(Paths.cache.uri.length + 1))),
  size: attempt("size", () => filesIn(Paths.cache).length),
}));
