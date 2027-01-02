import { Effect } from "effect";

/** Writes to a check's output at once, from code that awaits promises. Code in an Effect yields `Effect.log` itself. */
export const log = (...message: ReadonlyArray<unknown>): void => Effect.runSync(Effect.log(...message));
export const logWarning = (...message: ReadonlyArray<unknown>): void => Effect.runSync(Effect.logWarning(...message));
export const logError = (...message: ReadonlyArray<unknown>): void => Effect.runSync(Effect.logError(...message));
