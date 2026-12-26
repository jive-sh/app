import { Option } from "effect";
import { useRef } from "react";

const isSame = Option.makeEquivalence<unknown>((left, right) => left === right);

/**
 * React compares state, props and an effect's dependencies by identity, and two `Option.some("x")` are two objects. This
 * keeps the first of a run of Options that hold the same value, so what depends on one runs again only for another value.
 */
export function useStableOption<A>(maybeNext: Option.Option<A>): Option.Option<A> {
  const held = useRef(maybeNext);
  if (!isSame(held.current, maybeNext)) held.current = maybeNext;
  return held.current;
}
