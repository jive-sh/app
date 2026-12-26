import { describe, expect, test } from "bun:test";
import { Option } from "effect";
import { coveredBy, revealBy } from "./reveal";

const visible = { top: 100, bottom: 400 };
describe("how far a page scrolls for the field being typed into", () => {
  test.each([
    { name: "already above the keyboard", field: { top: 200, bottom: 240 }, by: 0 },
    { name: "under the keyboard", field: { top: 420, bottom: 460 }, by: 76 },
    { name: "half under it", field: { top: 380, bottom: 420 }, by: 36 },
    { name: "touching it, with no room", field: { top: 350, bottom: 395 }, by: 11 },
    { name: "above the top of the page", field: { top: 60, bottom: 100 }, by: -40 },
    { name: "taller than what is visible: never past its top", field: { top: 120, bottom: 600 }, by: 20 },
  ])("$name", ({ field, by }) => {
    expect(revealBy({ field, visible, room: 16 })).toBe(by);
  });
});

test.each([
  { name: "closed", maybeKeyboardTop: Option.none(), covered: 0 },
  { name: "open over the app", maybeKeyboardTop: Option.some(500), covered: 300 },
  { name: "open, and the app already ends above it", maybeKeyboardTop: Option.some(900), covered: 0 },
])("the keyboard $name covers $covered", ({ maybeKeyboardTop, covered }) => {
  expect(coveredBy({ appBottom: 800, maybeKeyboardTop })).toBe(covered);
});
