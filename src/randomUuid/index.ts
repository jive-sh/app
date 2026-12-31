import { Option, pipe, Predicate } from "effect";

const isRandomSource = (source: unknown): source is () => string => Predicate.isFunction(source);

/** Expo's native UUIDs: Java's `UUID.randomUUID()` and iOS's `UUID()`, both from the system's secure random source. */
export const randomUuid = (): string =>
  pipe(
    Option.liftPredicate(Predicate.isObject)(Reflect.get(globalThis, "expo")),
    Option.map((expo): unknown => Reflect.get(expo, "uuidv4")),
    Option.filter(isRandomSource),
    Option.getOrThrowWith(() => new Error("this app carries no secure random source")),
  )();
