import { expect, test } from "bun:test";
import { changesBetween } from "./changes";

test.each([
  { name: "nothing", before: "a\nb", after: "a\nb", changes: "" },
  { name: "one line for another", before: "a\nb\nc", after: "a\nx\nc", changes: "@ 2\n-b\n+x" },
  { name: "lines at the end", before: "a", after: "a\nb\nc", changes: "@ 2\n+b\n+c" },
  { name: "two places", before: "a\nb\nc\nd", after: "b\nc\nd\ne", changes: "@ 1\n-a\n@ 4\n+e" },
  { name: "the same line twice", before: "a\na\nb", after: "a\nb", changes: "@ 2\n-a" },
])("what changed: $name", ({ before, after, changes }) => {
  expect(changesBetween(before, after)).toBe(changes);
});
