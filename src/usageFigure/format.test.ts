import { expect, test } from "bun:test";
import { usageFigureInWords } from "./format";

test.each([
  { name: "a dollar amount reads as money, to the cent", figure: { unit: "dollars", currentMonth: 1.25 }, words: "$1.25" },
  { name: "a count keeps its unit, with thousands separated", figure: { unit: "calls", currentMonth: 12345 }, words: "12,345 calls" },
  { name: "a fraction keeps at most three decimals", figure: { unit: "GB", currentMonth: 0.0234567 }, words: "0.023 GB" },
])("$name", ({ figure, words }) => {
  expect(usageFigureInWords(figure)).toBe(words);
});
