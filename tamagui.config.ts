import { defaultConfig } from "@tamagui/config/v6";
import { createTamagui } from "tamagui";
import { PALETTES } from "./src/theme/palettes";

/**
 * Tamagui's default configuration (https://tamagui.dev/docs/core/config-v6) with a monospace font and two themes, light and dark, each
 * Tamagui's own theme of that name with the app's palette (`src/theme/palettes.ts`) over it. The theme follows the
 * person's Appearance choice (`src/theme`), never the browser's colour scheme on its own, so Tamagui adds no
 * prefers-color-scheme rules.
 */
export const tamaguiConfig = createTamagui({
  ...defaultConfig,
  themes: {
    light: { ...defaultConfig.themes.light, ...PALETTES.light },
    dark: { ...defaultConfig.themes.dark, ...PALETTES.dark },
  },
  /** `mono` draws the SSH key: the body font's sizes in the platform's monospace face. */
  fonts: { ...defaultConfig.fonts, mono: { ...defaultConfig.fonts.body, family: "monospace" } },
  settings: { ...defaultConfig.settings, shouldAddPrefersColorThemes: false },
});

export default tamaguiConfig;

type AppTamaguiConfig = typeof tamaguiConfig;

declare module "tamagui" {
  interface TamaguiCustomConfig extends AppTamaguiConfig {}
}
