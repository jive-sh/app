import type { WorkflowGraph } from "@jive-sh/workflow-platform";
import { expect, test } from "bun:test";
import { Option } from "effect";
import { today } from "../reviews/skillRefinement";
import { elementWords } from "./elementWords";

/** The heading over an element's comments, which names a step as the diagram does. */

const titled: WorkflowGraph = {
  ...today,
  steps: today.steps.map((step) => (step.id === "judge" ? { ...step, activity: { title: "Compare the replies", description: "", effects: [] } } : step)),
};

test.each([
  { key: "step:judge", withTitle: "Step: Compare the replies", without: "Step: Judge" },
  { key: "decision:judge", withTitle: "Decision after Compare the replies", without: "Decision after Judge" },
  { key: "line:step.judge.wins>step.install", withTitle: "Line: Compare the replies, wins, to Install", without: "Line: Judge, wins, to Install" },
  { key: "line:event.arrives>step.judge", withTitle: "Line: Arrives to Compare the replies", without: "Line: Arrives to Judge" },
  { key: "step:verifyCase", withTitle: "Step: Verify case", without: "Step: Verify case" },
  { key: "end:judge", withTitle: "End state: judge", without: "End state: judge" },
  { key: "event:judge", withTitle: "Start: Judge", without: "Start: Judge" },
])("$key reads $withTitle, and $without in a graph without titles", ({ key, withTitle, without }) => {
  expect(elementWords(key, Option.some(titled))).toBe(withTitle);
  expect(elementWords(key, Option.some(today))).toBe(without);
  expect(elementWords(key, Option.none())).toBe(without);
});
