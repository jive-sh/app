import { beforeEach, expect, test } from "bun:test";
import { Effect, Option } from "effect";
import { KeyValueStore } from "effect/persistence/KeyValueStore";
import { files, resetPhone } from "../../../testDoubles/phone";

/** The phone's store, over its files. */

const { deviceStore } = await import(".");
const store = Effect.runSync(
  Effect.provide(
    Effect.gen(function* () {
      return yield* KeyValueStore;
    }),
    deviceStore,
  ),
);
const getAt = (key: string) => Effect.runSync(Effect.map(store.get(key), Option.fromUndefinedOr));

beforeEach(resetPhone);

test("a key nobody wrote has nothing, and an empty text is a text", () => {
  expect(getAt("owner")).toEqual(Option.none());
  Effect.runSync(store.set("owner", ""));
  expect(getAt("owner")).toEqual(Option.some(""));
});

test("a key is a file in the app's own cache folder, spelled as it is given back", () => {
  Effect.runSync(store.set("7=20amber/jive/accounts=3Ame/=7B=7D", "saved"));
  expect(Object.fromEntries(files)).toEqual({ "cache/live-data/7=20amber/jive/accounts=3Ame/=7B=7D": "saved" });
  expect(Effect.runSync(store.keys)).toEqual(["7=20amber/jive/accounts=3Ame/=7B=7D"]);
  Effect.runSync(store.clearPrefix("7=20amber/jive"));
  expect(files.size).toBe(0);
});
