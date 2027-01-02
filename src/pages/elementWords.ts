import type { WorkflowGraph } from "@jive-sh/workflow-platform";
import { Array as Arr, Option, pipe } from "effect";

/** A name in the code's spelling as words: `verifyCase` is "Verify case". */
const wordsOf = (name: string): string => {
  const words = name.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/** What the diagram calls a step: the title its graph gives it, and its id in words without one. */
const stepWords = (id: string, maybeGraph: Option.Option<WorkflowGraph>): string =>
  pipe(
    maybeGraph,
    Option.flatMap(({ steps }) => Arr.findFirst(steps, (step) => step.id === id)),
    Option.flatMap(({ activity }) => Option.fromUndefinedOr(activity)),
    Option.match({ onNone: () => wordsOf(id), onSome: ({ title }) => title }),
  );

/**
 * An element's key in words for its heading: `step:verifyCase` is "Step: " and the step's title in `maybeGraph`, or "Step:
 * Verify case" without one, and `end:installed` is "End state: installed".
 */
export function elementWords(key: string, maybeGraph: Option.Option<WorkflowGraph>): string {
  const [kind = "", ...rest] = key.split(":");
  const id = rest.join(":");
  const named = wordsOf(id);
  switch (kind) {
    case "step":
      return `Step: ${stepWords(id, maybeGraph)}`;
    case "decision":
      return `Decision after ${stepWords(id, maybeGraph)}`;
    case "end":
      return `End state: ${id}`;
    case "event":
      return `Start: ${named}`;
    case "line":
      return `Line: ${lineWords(id, maybeGraph)}`;
    default:
      return key;
  }
}

/** A line's id (`step.judge.wins>step.install`) in words: "Judge, wins, to Install". */
function lineWords(id: string, maybeGraph: Option.Option<WorkflowGraph>): string {
  const [from = "", to = ""] = id.split(">");
  const place = (part: string) => {
    const [kind = "", name = "", ...end] = part.split(".");
    const named = kind === "end" ? `end state ${[name, ...end].join(".")}` : kind === "step" ? stepWords(name, maybeGraph) : wordsOf(name);
    return end.length > 0 && kind === "step" ? `${named}, ${end.join(".")},` : named;
  };
  return `${place(from)} to ${place(to)}`;
}
