import { defaultConfig } from "@tamagui/config/v6";
import { FAMILIES } from "./src/theme/families";
import { LOOK_NAMES, LOOKS, type LookName, type ThemeName } from "./src/theme/palettes";
import { createTamagui } from "./src/theme/tamagui";

const inkLight = { ...defaultConfig.themes.light, ...LOOKS.ink.palettes.light, ...LOOKS.ink.shape };
const inkDark = { ...defaultConfig.themes.dark, ...LOOKS.ink.palettes.dark, ...LOOKS.ink.shape };

/** Each look in each scheme: Tamagui's own theme of that scheme with the look's palette and shape over it (`src/theme/palettes.ts`). */
const lookThemes = Object.fromEntries(LOOK_NAMES.flatMap((look) => [
  [`light_${look}`, { ...inkLight, ...LOOKS[look].palettes.light, ...LOOKS[look].shape }],
  [`dark_${look}`, { ...inkDark, ...LOOKS[look].palettes.dark, ...LOOKS[look].shape }],
])) as Record<ThemeName, typeof inkLight>;

/** A look's face and weights, over the body font's sizes. */
const bodyFont = (look: LookName) => {
  const { body } = defaultConfig.fonts;
  const { shape } = LOOKS[look];
  return { ...body, family: FAMILIES[shape.family], weight: { ...body.weight, text: shape["weight-text"], strong: shape["weight-strong"] } };
};

/** The same font in each look, which Tamagui's FontLanguage switches between. */
const lookFonts = Object.fromEntries(LOOK_NAMES.map((look) => [`body_${look}`, bodyFont(look)])) as Record<`body_${LookName}`, ReturnType<typeof bodyFont>>;


/**
 * Tamagui's default configuration (https://tamagui.dev/docs/core/config-v6) with a monospace font and a theme for each of
 * the person's looks in light and in dark. The theme follows the person's choices in Preferences (`src/theme`), never the
 * browser's colour scheme on its own, so Tamagui adds no prefers-color-scheme rules.
 */
export const tamaguiConfig = createTamagui({
  ...defaultConfig,
  themes: { light: inkLight, dark: inkDark, ...lookThemes },
  /** `mono` draws the SSH key: the body font's sizes in the platform's monospace face. */
  fonts: { ...defaultConfig.fonts, body: bodyFont("ink"), ...lookFonts, mono: { ...defaultConfig.fonts.body, family: "monospace" } },
  settings: { ...defaultConfig.settings, shouldAddPrefersColorThemes: false },
});

export default tamaguiConfig;

type AppTamaguiConfig = typeof tamaguiConfig;

declare module "@tamagui/core" {
  interface TamaguiCustomConfig extends AppTamaguiConfig {}
}
