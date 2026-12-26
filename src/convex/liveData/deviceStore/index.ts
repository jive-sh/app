import { Effect, Layer, Option } from "effect";
import { KeyValueStore, KeyValueStoreError, makeStringOnly } from "effect/persistence/KeyValueStore";
import { Directory, File, Paths } from "expo-file-system";
import { storedText } from "./storedText";

/**
 * The app's store: one file per key in a folder of its own in Jive's private cache, which no other app can read,
 * Android's backup leaves out and the system may empty when storage runs low. Every call is synchronous, so a saved copy
 * is there the first time a page is drawn. A key is a path of file-safe names, and a prefix names a folder.
 */
const getFolder = () => new Directory(Paths.cache, "live-data");

const attempt = <A>(method: string, run: () => A) =>
  Effect.try({ try: run, catch: (cause) => new KeyValueStoreError({ method, message: "The device's storage failed", cause }) });

const filesIn = (folder: Directory): ReadonlyArray<File> =>
  folder.exists ? folder.list().flatMap((entry) => (entry instanceof Directory ? filesIn(entry) : [entry])) : [];

const removeFolder = (folder: Directory) => {
  if (folder.exists) folder.delete();
};

export const deviceStore = Layer.succeed(
  KeyValueStore,
  makeStringOnly({
    get: (key) =>
      Effect.flatMap(
        attempt("get", () => {
          const file = new File(getFolder(), key);
          return file.exists ? Option.some(file.textSync()) : Option.none();
        }),
        storedText,
      ),
    set: (key, value) =>
      attempt("set", () => {
        const file = new File(getFolder(), key);
        file.create({ intermediates: true, overwrite: true });
        file.writeSync(value);
      }),
    remove: (key) =>
      attempt("remove", () => {
        const file = new File(getFolder(), key);
        if (file.exists) file.delete();
      }),
    clearPrefix: (prefix) => attempt("clearPrefix", () => removeFolder(new Directory(getFolder(), prefix))),
    clear: attempt("clear", () => removeFolder(getFolder())),
    // A folder's address ends in a slash, and an address escapes characters a key has as they are.
    keys: attempt("keys", () => filesIn(getFolder()).map(({ uri }) => decodeURIComponent(uri.slice(getFolder().uri.length)))),
    size: attempt("size", () => filesIn(getFolder()).length),
  }),
);
