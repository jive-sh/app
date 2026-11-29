import { describe, expect, test } from "bun:test";
import { appearanceChoiceOf } from "./interface";

describe("the saved appearance choice", () => {
  test.each([
    { saved: "system", choice: "system" },
    { saved: "light", choice: "light" },
    { saved: "dark", choice: "dark" },
    { saved: null, choice: "system" },
    { saved: "sepia", choice: "system" },
  ])("$saved reads as $choice", ({ saved, choice }) => {
    expect(appearanceChoiceOf(saved)).toBe(choice);
  });
});
