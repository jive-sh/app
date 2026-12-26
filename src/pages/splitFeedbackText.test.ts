import { expect, test } from "bun:test";
import { Option } from "effect";
import { feedbackText } from "./splitFeedbackText";

test("post text remains plain while explicit web addresses have separate links", () => {
  const source = "<b>Hello</b> https://example.com/reports?q=1. Next: http://example.org/help";
  const parts = feedbackText(source);
  expect(parts.map(({ text }) => text).join("")).toBe(source);
  expect(parts.flatMap(({ maybeHref }) => Option.toArray(maybeHref))).toEqual([
    "https://example.com/reports?q=1", "http://example.org/help",
  ]);
});

test("script addresses, credentials, and malformed links stay plain", () => {
  const source = "javascript:alert(1) https://token@example.com/ https://% <script>hello</script>";
  expect(feedbackText(source)).toEqual([{ text: source, maybeHref: Option.none() }]);
});
