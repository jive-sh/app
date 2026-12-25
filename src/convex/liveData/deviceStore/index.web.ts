import { Option, pipe, Result } from "effect";
import { layerMemory, layerStorage } from "effect/persistence/KeyValueStore";

/**
 * The website's store: `sessionStorage`, beside the session token. It belongs to one tab, survives a reload and is gone
 * with the tab. Any script running on jive.sh in that tab can read it, as it can the session token. A browser that
 * blocks storage gets one in memory.
 */
export const deviceStore = pipe(
  Result.getSuccess(Result.try(() => window.sessionStorage)),
  Option.match({ onNone: () => layerMemory, onSome: (storage) => layerStorage(() => storage) }),
);
