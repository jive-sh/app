import { Option } from "effect";
import { ErrorText } from "./components";
import type { Content } from "./content";

/** Draws what an Option holds, and nothing for none. */
export const drawSome = <A,>(maybeValue: Option.Option<A>, draw: (value: A) => Content): Content =>
  Option.match(maybeValue, { onNone: () => <></>, onSome: draw });

/** What went wrong with a row or a form, at its left edge. Nothing while nothing did. */
export const RowProblem = ({ maybeProblem }: { readonly maybeProblem: Option.Option<string> }) => (
  <>
    {drawSome(maybeProblem, (problem) => (
      <ErrorText mt="0" text="left">
        {problem}
      </ErrorText>
    ))}
  </>
);
