/**
 * Every colour the app draws, one palette per theme, keyed by the Tamagui theme value each one becomes
 * (`tamagui.config.ts`): `background`, `color` and `border-color` are Tamagui's own names, which its components read,
 * and the rest are this app's. Alex is colourblind, so meaning never rests on colour alone (the trust labels carry ✓ or
 * ⚠ and words, the selected appearance carries ✓) and colours drawn side by side differ in lightness: text against
 * the background, the not-trusted box against the page, a filled button against an outlined one.
 */
export interface Palette {
  readonly background: string;
  readonly color: string;
  /** Notes and labels, a step lighter (light theme) or darker (dark theme) than `color`, still readable on the background. */
  readonly "muted-color": string;
  /** Outlines of buttons, fields and cards. */
  readonly "border-color": string;
  /** The strips the tabs fill, a step from the background in lightness. */
  readonly "strip-background": string;
  /** The bar under a tab that isn't selected. */
  readonly "strip-line": string;
  /** A boxed tab that isn't selected. */
  readonly "tab-background": string;
  /** Between two rows. */
  readonly "line-color": string;
  readonly "placeholder-color": string;
  /** A filled button: the theme's text colour as its background. */
  readonly "primary-background": string;
  readonly "primary-color": string;
  readonly "error-color": string;
  /** "✓ Trusted", bold beside its symbol. */
  readonly "trusted-color": string;
  /** "⚠ Not trusted", on a box far from the background in lightness. */
  readonly "not-trusted-background": string;
  readonly "not-trusted-color": string;
  readonly "disabled-color": string;
}

export type ThemeName = "light" | "dark";

export const PALETTES: Readonly<Record<ThemeName, Palette>> = {
  light: {
    background: "#ffffff",
    color: "#111111",
    "muted-color": "#4d4d4d",
    "border-color": "#767676",
    "strip-background": "#ececec",
    "strip-line": "#d0d0d0",
    "tab-background": "#d6d6d6",
    "line-color": "#d0d0d0",
    "placeholder-color": "#6b6b6b",
    "primary-background": "#111111",
    "primary-color": "#ffffff",
    "error-color": "#a40e0e",
    "trusted-color": "#12632b",
    "not-trusted-background": "#f6d27a",
    "not-trusted-color": "#2e1f00",
    "disabled-color": "#8a8a8a",
  },
  dark: {
    background: "#121212",
    color: "#f1f1f1",
    "muted-color": "#b3b3b3",
    "border-color": "#8c8c8c",
    "strip-background": "#232323",
    "strip-line": "#363636",
    "tab-background": "#363636",
    "line-color": "#363636",
    "placeholder-color": "#9a9a9a",
    "primary-background": "#f1f1f1",
    "primary-color": "#121212",
    "error-color": "#ff9b8f",
    "trusted-color": "#7fd69a",
    "not-trusted-background": "#6b4f00",
    "not-trusted-color": "#ffe7a8",
    "disabled-color": "#7a7a7a",
  },
};
