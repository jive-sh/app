import { Effect, Function, Option } from "effect";

/** What Effect's `KeyValueStore` reads for a key: its text, or for a key it doesn't have, what a function that returns nothing gives. */
export const storedText = Option.match({ onNone: () => Effect.sync(Function.constUndefined), onSome: (text: string) => Effect.succeed(text) });
