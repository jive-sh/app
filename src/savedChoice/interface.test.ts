import { describe, expect, test } from "bun:test";
import { choiceOf } from "./interface";

describe("a saved choice", () => {
  test.each([
    { saved: "system", choice: "system" }, { saved: "light", choice: "light" }, { saved: "dark", choice: "dark" },
    { saved: null, choice: "system" }, { saved: "sepia", choice: "system" }, { saved: "", choice: "system" },
  ])("of appearance: $saved reads as $choice", ({ saved, choice }) => {
    expect(choiceOf({ choices: ["system", "light", "dark"], fallback: "system" }, saved)).toBe(choice);
  });

  test.each([
    { saved: "flat", choice: "flat" }, { saved: "boxed", choice: "boxed" }, { saved: null, choice: "flat" }, { saved: "round", choice: "flat" },
  ])("of tab style: $saved reads as $choice", ({ saved, choice }) => {
    expect(choiceOf({ choices: ["flat", "boxed"], fallback: "flat" }, saved)).toBe(choice);
  });
});
