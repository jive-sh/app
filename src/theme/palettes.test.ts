import { describe, expect, test } from "bun:test";
import { LOOK_NAMES, LOOKS, type Palette } from "./palettes";

/** How bright one of a colour's three parts is, from 0 to 1. Its two digits start at `at`. */
const brightness = (hex: string, at: number): number => {
  const part = Number.parseInt(hex.slice(at, at + 2), 16) / 255;
  return part <= 0.03928 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
};
/** WCAG's relative luminance: what is left of a colour in grayscale. */
const luminance = (hex: string): number => 0.2126 * brightness(hex, 1) + 0.7152 * brightness(hex, 3) + 0.0722 * brightness(hex, 5);
const contrast = (a: string, b: string): number => {
  const both = [luminance(a), luminance(b)];
  return (Math.max(...both) + 0.05) / (Math.min(...both) + 0.05);
};

const TEXTS: ReadonlyArray<{ readonly text: keyof Palette; readonly on: keyof Palette }> = [
  { text: "color", on: "background" },
  { text: "muted-color", on: "background" },
  { text: "placeholder-color", on: "background" },
  { text: "error-color", on: "background" },
  { text: "trusted-color", on: "background" },
  { text: "not-trusted-color", on: "not-trusted-background" },
  { text: "color", on: "strip-background" },
  { text: "muted-color", on: "strip-background" },
  { text: "color", on: "tab-background" },
  { text: "primary-color", on: "primary-background" },
];

describe.each(LOOK_NAMES.flatMap((look) => (["light", "dark"] as const).map((scheme) => ({ look, scheme }))))("$look, $scheme", ({ look, scheme }) => {
  const palette: Palette = LOOKS[look].palettes[scheme];

  test("every text is at 4.5:1 or more on what it is drawn on", () => {
    expect(TEXTS.map(({ text, on }) => ({ pair: `${text} on ${on}`, ratio: contrast(palette[text], palette[on]) })).filter(({ ratio }) => ratio < 4.5)).toEqual(
      [],
    );
  });

  test("a chosen thing and an unchosen one differ in lightness, not only in hue", () => {
    expect(contrast(palette["primary-background"], palette["tab-background"])).toBeGreaterThanOrEqual(3);
    expect(contrast(palette["primary-background"], palette["strip-line"])).toBeGreaterThanOrEqual(3);
    expect(contrast(palette["primary-background"], palette.background)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(palette["border-color"], palette.background)).toBeGreaterThanOrEqual(3);
  });
});

test("the themes differ for real, in grayscale too: palette or shape, never one hue over another", () => {
  const seen = LOOK_NAMES.map((look) => JSON.stringify(LOOKS[look].shape));
  expect(new Set(seen).size).toBe(LOOK_NAMES.length);
});
