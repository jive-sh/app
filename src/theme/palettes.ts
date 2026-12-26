import type { LookName } from "../preferences";

/**
 * Every colour the app draws, one palette per theme, keyed by the Tamagui theme value each one becomes
 * (`tamagui.config.ts`): `background`, `color` and `border-color` are Tamagui's own names, which its components read,
 * and the rest are this app's. Not everyone sees colours apart, so meaning never rests on colour alone (the trust labels carry ✓ or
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

export type Scheme = "light" | "dark";

const INK: Readonly<Record<Scheme, Palette>> = {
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

const SLATE: Readonly<Record<Scheme, Palette>> = {
  light: {
    background: "#f3f6fa",
    color: "#0f1c2e",
    "muted-color": "#3f4f65",
    "border-color": "#5f7087",
    "strip-background": "#dde6f0",
    "strip-line": "#c3d0de",
    "tab-background": "#c9d6e4",
    "line-color": "#c3d0de",
    "placeholder-color": "#536277",
    "primary-background": "#1f4e8c",
    "primary-color": "#ffffff",
    "disabled-color": "#7b8798",
    "error-color": "#a40e0e",
    "trusted-color": "#0d5526",
    "not-trusted-background": "#f6d27a",
    "not-trusted-color": "#2e1f00",
  },
  dark: {
    background: "#0d1520",
    color: "#e6eef8",
    "muted-color": "#a9b8ca",
    "border-color": "#7d8ea4",
    "strip-background": "#172334",
    "strip-line": "#2b3b52",
    "tab-background": "#2a3a50",
    "line-color": "#2b3b52",
    "placeholder-color": "#8fa0b5",
    "primary-background": "#9cc4ff",
    "primary-color": "#08203f",
    "disabled-color": "#6b7a8e",
    "error-color": "#ff9b8f",
    "trusted-color": "#7fd69a",
    "not-trusted-background": "#6b4f00",
    "not-trusted-color": "#ffe7a8",
  },
};

const PAPER: Readonly<Record<Scheme, Palette>> = {
  light: {
    background: "#fbf5e6",
    color: "#2b2118",
    "muted-color": "#5c4b3a",
    "border-color": "#8a745c",
    "strip-background": "#efe3c8",
    "strip-line": "#d8c7a3",
    "tab-background": "#dfcfab",
    "line-color": "#d8c7a3",
    "placeholder-color": "#6b5946",
    "primary-background": "#5b2e12",
    "primary-color": "#fff8e8",
    "disabled-color": "#8f7f6a",
    "error-color": "#a40e0e",
    "trusted-color": "#0d5526",
    "not-trusted-background": "#f6d27a",
    "not-trusted-color": "#2e1f00",
  },
  dark: {
    background: "#1d1711",
    color: "#f3e8d3",
    "muted-color": "#c2b095",
    "border-color": "#94805f",
    "strip-background": "#2a2219",
    "strip-line": "#43372a",
    "tab-background": "#40342a",
    "line-color": "#43372a",
    "placeholder-color": "#a8957a",
    "primary-background": "#e8b878",
    "primary-color": "#2b1a08",
    "disabled-color": "#7d6d58",
    "error-color": "#ff9b8f",
    "trusted-color": "#7fd69a",
    "not-trusted-background": "#6b4f00",
    "not-trusted-color": "#ffe7a8",
  },
};

const TERMINAL: Readonly<Record<Scheme, Palette>> = {
  light: {
    background: "#f2f7f0",
    color: "#0d2410",
    "muted-color": "#35543a",
    "border-color": "#557a5b",
    "strip-background": "#dcebd8",
    "strip-line": "#bcd4b8",
    "tab-background": "#c6ddc1",
    "line-color": "#bcd4b8",
    "placeholder-color": "#466449",
    "primary-background": "#0f5a1f",
    "primary-color": "#f2fff2",
    "disabled-color": "#7a8f7c",
    "error-color": "#a40e0e",
    "trusted-color": "#0d5526",
    "not-trusted-background": "#f6d27a",
    "not-trusted-color": "#2e1f00",
  },
  dark: {
    background: "#050b06",
    color: "#b9f5c0",
    "muted-color": "#7fbf88",
    "border-color": "#4f8a58",
    "strip-background": "#0d1a10",
    "strip-line": "#1f3a25",
    "tab-background": "#1c3522",
    "line-color": "#1f3a25",
    "placeholder-color": "#6fae79",
    "primary-background": "#7dff8e",
    "primary-color": "#03210a",
    "disabled-color": "#4d6b52",
    "error-color": "#ff9b8f",
    "trusted-color": "#7fd69a",
    "not-trusted-background": "#6b4f00",
    "not-trusted-color": "#ffe7a8",
  },
};

const BLOOM: Readonly<Record<Scheme, Palette>> = {
  light: {
    background: "#fff5fa",
    color: "#35102a",
    "muted-color": "#6e3a5c",
    "border-color": "#a0688c",
    "strip-background": "#fbdfee",
    "strip-line": "#efbfd9",
    "tab-background": "#f3cbe0",
    "line-color": "#efbfd9",
    "placeholder-color": "#7d4c6b",
    "primary-background": "#a3195f",
    "primary-color": "#ffffff",
    "disabled-color": "#9a7c8d",
    "error-color": "#a40e0e",
    "trusted-color": "#0d5526",
    "not-trusted-background": "#f6d27a",
    "not-trusted-color": "#2e1f00",
  },
  dark: {
    background: "#1c0c17",
    color: "#ffe6f3",
    "muted-color": "#dba7c5",
    "border-color": "#a5708f",
    "strip-background": "#2c1525",
    "strip-line": "#4b2740",
    "tab-background": "#45233a",
    "line-color": "#4b2740",
    "placeholder-color": "#c08bab",
    "primary-background": "#ff9bcb",
    "primary-color": "#3d0722",
    "disabled-color": "#846276",
    "error-color": "#ff9b8f",
    "trusted-color": "#7fd69a",
    "not-trusted-background": "#6b4f00",
    "not-trusted-color": "#ffe7a8",
  },
};

const BOLD: Readonly<Record<Scheme, Palette>> = {
  light: {
    background: "#ffffff",
    color: "#000000",
    "muted-color": "#262626",
    "border-color": "#000000",
    "strip-background": "#ffffff",
    "strip-line": "#8c8c8c",
    "tab-background": "#dcdcdc",
    "line-color": "#8c8c8c",
    "placeholder-color": "#404040",
    "primary-background": "#000000",
    "primary-color": "#ffffff",
    "disabled-color": "#767676",
    "error-color": "#a40e0e",
    "trusted-color": "#0d5526",
    "not-trusted-background": "#f6d27a",
    "not-trusted-color": "#2e1f00",
  },
  dark: {
    background: "#000000",
    color: "#ffffff",
    "muted-color": "#dedede",
    "border-color": "#ffffff",
    "strip-background": "#000000",
    "strip-line": "#6b6b6b",
    "tab-background": "#2e2e2e",
    "line-color": "#6b6b6b",
    "placeholder-color": "#c4c4c4",
    "primary-background": "#ffffff",
    "primary-color": "#000000",
    "disabled-color": "#8c8c8c",
    "error-color": "#ff9b8f",
    "trusted-color": "#7fd69a",
    "not-trusted-background": "#6b4f00",
    "not-trusted-color": "#ffe7a8",
  },
};

/** What else a theme sets than its colours: how round, how heavy, in which family and how thickly outlined things are. */
export interface Shape {
  /** Buttons, fields and the segmented choices. */
  readonly "radius-control": number;
  /** Tabs, tags and the not-trusted box. */
  readonly "radius-small": number;
  readonly "weight-text": "400" | "500";
  readonly "weight-strong": "600" | "700" | "800" | "900";
  /** Resolved by the system: its own face, its serif or its monospace. */
  readonly family: "system" | "serif" | "monospace";
  readonly "border-width": number;
}

/** The themes a person chooses from in Preferences, by name. */
export const LOOKS = {
  ink: {
    label: "Ink",
    palettes: INK,
    shape: { "radius-control": 8, "radius-small": 4, "weight-text": "400", "weight-strong": "700", family: "system", "border-width": 1 },
  },
  slate: {
    label: "Slate",
    palettes: SLATE,
    shape: { "radius-control": 12, "radius-small": 6, "weight-text": "400", "weight-strong": "600", family: "system", "border-width": 1 },
  },
  paper: {
    label: "Paper",
    palettes: PAPER,
    shape: { "radius-control": 2, "radius-small": 2, "weight-text": "400", "weight-strong": "700", family: "serif", "border-width": 1 },
  },
  terminal: {
    label: "Terminal",
    palettes: TERMINAL,
    shape: { "radius-control": 0, "radius-small": 0, "weight-text": "400", "weight-strong": "700", family: "monospace", "border-width": 1 },
  },
  bloom: {
    label: "Bloom",
    palettes: BLOOM,
    shape: { "radius-control": 20, "radius-small": 12, "weight-text": "500", "weight-strong": "800", family: "system", "border-width": 1 },
  },
  bold: {
    label: "Bold",
    palettes: BOLD,
    shape: { "radius-control": 4, "radius-small": 0, "weight-text": "500", "weight-strong": "900", family: "system", "border-width": 2 },
  },
} as const satisfies Readonly<Record<string, { readonly label: string; readonly palettes: Readonly<Record<Scheme, Palette>>; readonly shape: Shape }>>;

export { LOOK_NAMES } from "../preferences";
export type { LookName } from "../preferences";
export type ThemeName = `${Scheme}_${LookName}`;
