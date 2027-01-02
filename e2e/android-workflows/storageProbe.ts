import { Effect, Exit, Option } from "effect";
import { KeyValueStore } from "effect/persistence/KeyValueStore";
import * as SecureStore from "expo-secure-store";
import { deviceStore } from "../../src/convex/liveData/deviceStore";

/**
 * Only in the fixture's build. Reads the app's store and an asynchronous one during the same first run of its code, and
 * writes to Android's log what each had by then. A page can show a saved copy at once only if its store answers at once.
 */
const KEY = "storage-probe/a=20name";

const atOnce = <A>(read: Exit.Exit<A, unknown>) => (Exit.isSuccess(read) ? { answered: true, value: read.value } : { answered: false });

const synchronous = Effect.runSyncExit(
  Effect.provide(
    Effect.gen(function* () {
      const store = yield* KeyValueStore;
      const read = Effect.map(store.get(KEY), (value) => Option.getOrElse(Option.fromUndefinedOr(value), () => "nothing"));
      const fromLastLaunch = yield* read;
      yield* store.set(KEY, "saved");
      return { fromLastLaunch, justWritten: yield* read, listed: (yield* store.keys).includes(KEY) };
    }),
    deviceStore,
  ),
);
const asynchronous = Effect.runSyncExit(Effect.promise(() => SecureStore.getItemAsync("jive.storageProbe")));

Effect.runSync(Effect.log("JIVE_STORAGE_PROBE " + JSON.stringify({ synchronous: atOnce(synchronous), asynchronous: atOnce(asynchronous) })));
