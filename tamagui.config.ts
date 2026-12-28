import { defaultConfig } from "@tamagui/config/v6";
import { FAMILIES } from "./src/theme/families";
import { LOOKS, type LookName, type ThemeName } from "./src/theme/palettes";
import { createTamagui } from "./src/theme/tamagui";
import type { RADIUS_CONTROL, RADIUS_SMALL } from "./src/theme/shape";

const inkLight = { ...defaultConfig.themes.light, ...LOOKS.ink.palettes.light, ...LOOKS.ink.shape };
const inkDark = { ...defaultConfig.themes.dark, ...LOOKS.ink.palettes.dark, ...LOOKS.ink.shape };

/** A look in one scheme: Tamagui's own theme of that scheme with the look's palette and shape over it (`src/theme/palettes.ts`). */
const light = (look: LookName) => ({ ...inkLight, ...LOOKS[look].palettes.light, ...LOOKS[look].shape });
const dark = (look: LookName) => ({ ...inkDark, ...LOOKS[look].palettes.dark, ...LOOKS[look].shape });
const lookThemes = {
  light_ink: light("ink"),
  dark_ink: dark("ink"),
  light_slate: light("slate"),
  dark_slate: dark("slate"),
  light_paper: light("paper"),
  dark_paper: dark("paper"),
  light_terminal: light("terminal"),
  dark_terminal: dark("terminal"),
  light_bloom: light("bloom"),
  dark_bloom: dark("bloom"),
  light_bold: light("bold"),
  dark_bold: dark("bold"),
} satisfies Readonly<Record<ThemeName, object>>;

/** A look's face and weights, over the body font's sizes. */
const bodyFont = (look: LookName) => {
  const { body } = defaultConfig.fonts;
  const { shape } = LOOKS[look];
  return { ...body, family: FAMILIES[shape.family], weight: { ...body.weight, text: shape["weight-text"], strong: shape["weight-strong"] } };
};

/** The same font in each look, which Tamagui's FontLanguage switches between. */
const lookFonts = {
  body_ink: bodyFont("ink"),
  body_slate: bodyFont("slate"),
  body_paper: bodyFont("paper"),
  body_terminal: bodyFont("terminal"),
  body_bloom: bodyFont("bloom"),
  body_bold: bodyFont("bold"),
} satisfies Readonly<Record<`body_${LookName}`, object>>;

const monoFont = {
  ...defaultConfig.fonts.body,
  family: FAMILIES.monospace,
  weight: { ...defaultConfig.fonts.body.weight, text: "400", strong: "700" },
};

/**
 * Tamagui's default configuration (https://tamagui.dev/docs/core/config-v6) with a theme for each of
 * the person's looks in light and in dark. The theme follows the person's choices in Preferences (`src/theme`), never the
 * browser's colour scheme on its own, so Tamagui adds no prefers-color-scheme rules.
 */
export const tamaguiConfig = createTamagui({
  ...defaultConfig,
  themes: { light: inkLight, dark: inkDark, ...lookThemes },
  fonts: { ...defaultConfig.fonts, body: bodyFont("ink"), mono: monoFont, ...lookFonts },
  settings: { ...defaultConfig.settings, shouldAddPrefersColorThemes: false },
});

export default tamaguiConfig;

type AppTamaguiConfig = typeof tamaguiConfig;
/** Every look's theme carries these radii. Tamagui finds a theme's value by its name, and its types take the names of tokens only. */
type LookRadii = Readonly<Record<typeof RADIUS_CONTROL | typeof RADIUS_SMALL, unknown>>;

declare module "@tamagui/core" {
  interface TamaguiCustomConfig extends AppTamaguiConfig {
    readonly tokens: AppTamaguiConfig["tokens"] & { readonly radius: LookRadii };
  }
}
