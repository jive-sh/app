/**
 * Every colour the app draws, one palette per theme. Alex is colourblind, so meaning never rests on colour alone (the
 * trust labels carry ✓ or ⚠ and words, the selected appearance carries ✓) and colours drawn side by side differ in
 * lightness: text against the background, the not-trusted box against the page, a filled button against an outlined one.
 */
export interface Palette {
  readonly background: string;
  readonly text: string;
  /** Notes and labels, a step lighter (light theme) or darker (dark theme) than `text`, still readable on the background. */
  readonly mutedText: string;
  /** Outlines of buttons, fields and cards. */
  readonly border: string;
  /** A filled button: the theme's text colour as its background. */
  readonly primaryBackground: string;
  readonly primaryText: string;
  readonly errorText: string;
  /** "✓ Trusted", bold beside its symbol. */
  readonly trustedText: string;
  /** "⚠ Not trusted", on a box far from the background in lightness. */
  readonly notTrustedBackground: string;
  readonly notTrustedText: string;
  readonly disabledText: string;
  /** The status bar's icons: dark on the light theme, light on the dark theme. */
  readonly statusBarStyle: "dark-content" | "light-content";
}

export type ThemeName = "light" | "dark";

export const PALETTES: Readonly<Record<ThemeName, Palette>> = {
  light: {
    background: "#ffffff",
    text: "#111111",
    mutedText: "#4d4d4d",
    border: "#767676",
    primaryBackground: "#111111",
    primaryText: "#ffffff",
    errorText: "#a40e0e",
    trustedText: "#12632b",
    notTrustedBackground: "#f6d27a",
    notTrustedText: "#2e1f00",
    disabledText: "#8a8a8a",
    statusBarStyle: "dark-content",
  },
  dark: {
    background: "#121212",
    text: "#f1f1f1",
    mutedText: "#b3b3b3",
    border: "#8c8c8c",
    primaryBackground: "#f1f1f1",
    primaryText: "#121212",
    errorText: "#ff9b8f",
    trustedText: "#7fd69a",
    notTrustedBackground: "#6b4f00",
    notTrustedText: "#ffe7a8",
    disabledText: "#7a7a7a",
    statusBarStyle: "light-content",
  },
};
