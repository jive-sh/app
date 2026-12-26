import { Effect, Layer, Option, pipe, Result } from "effect";
import { KeyValueStore, layerMemory, layerStorage, prefix } from "effect/persistence/KeyValueStore";

/**
 * The website's store: `sessionStorage`, beside the session token. It belongs to one tab, survives a reload and is gone
 * with the tab. Any script running on jive.sh in that tab can read it, as it can the session token. A browser that
 * blocks storage gets one in memory.
 */
const storage = pipe(
  Result.getSuccess(Result.try(() => window.sessionStorage)),
  Option.match({ onNone: () => layerMemory, onSome: (storage) => layerStorage(() => storage) }),
);

/** Everything here has a name of its own beside what else the tab keeps. */
export const deviceStore = Layer.provide(
  Layer.effect(
    KeyValueStore,
    Effect.gen(function* () {
      return prefix(yield* KeyValueStore, "live-data/");
    }),
  ),
  storage,
);
