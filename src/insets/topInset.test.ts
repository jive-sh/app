import { describe, expect, test } from "bun:test";
import { Option } from "effect";
import { topInset } from "./topInset";

describe("where a page starts under the status bar", () => {
  test.each([
    { name: "the window's height when it has one", maybeFromWindow: Option.some(51.4), inset: 51.4 },
    { name: "Android's own height when the window has no insets yet", maybeFromWindow: Option.some(0), inset: 24 },
    { name: "Android's own height when React Native has none", maybeFromWindow: Option.none(), inset: 24 },
  ])("$name", ({ maybeFromWindow, inset }) => {
    expect(topInset({ maybeFromWindow, fromResources: 24 })).toBe(inset);
  });
});
