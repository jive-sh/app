import { describe, expect, test } from "bun:test";
import { topInset } from "./topInset";

describe("where a page starts under the status bar", () => {
  test.each([
    { name: "the window's height when it has one", fromWindow: 51.4, inset: 51.4 },
    { name: "Android's own height when the window has no insets yet", fromWindow: 0, inset: 24 },
    { name: "Android's own height when React Native has none", fromWindow: undefined, inset: 24 },
    { name: "Android's own height when React Native's is null", fromWindow: null, inset: 24 },
  ])("$name", ({ fromWindow, inset }) => {
    expect(topInset({ fromWindow, fromResources: 24 })).toBe(inset);
  });
});
