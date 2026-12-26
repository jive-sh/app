import { Function, Option, Schema } from "effect";

/** JSON's null: what a server's function without an answer returns, and what a native module answers for nothing. */
export const ABSENT: unknown = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Unknown))("null");

/** The value as a library outside this app gives it. */
export const orAbsent = <A>(maybeValue: Option.Option<A>): unknown => Option.match(maybeValue, { onNone: () => ABSENT, onSome: Function.identity });
