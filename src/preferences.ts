import { APPEARANCE_CHOICES, LOOK_NAMES, TAB_STYLES } from "@jive-sh/server-client";

export { APPEARANCE_CHOICES, LOOK_NAMES, TAB_STYLES };

/** Which theme every page is drawn in: the phone's or browser's own (`system`), or always light or always dark. */
export type AppearanceChoice = (typeof APPEARANCE_CHOICES)[number];

/** Which theme the pages are drawn in (`theme/palettes.ts`). */
export type LookName = (typeof LOOK_NAMES)[number];

/** How tabs look (Alex, 2026-11-30: "let's go with B for now. honestly make it a configurable thing in Preferences under Account"): B is `flat`, A, ozy-app's, is `boxed`. */
export type TabStyle = (typeof TAB_STYLES)[number];

export type Preferences = { readonly appearance?: AppearanceChoice; readonly theme?: LookName; readonly tabStyle?: TabStyle };

export const DEFAULT_PREFERENCES = { appearance: "system", theme: "ink", tabStyle: "flat" } as const satisfies Required<Preferences>;

export const preferenceValues = (stored: { readonly appearance?: unknown; readonly theme?: unknown; readonly tabStyle?: unknown }): Preferences => {
  const appearance = APPEARANCE_CHOICES.find((value) => value === stored.appearance);
  const theme = LOOK_NAMES.find((value) => value === stored.theme);
  const tabStyle = TAB_STYLES.find((value) => value === stored.tabStyle);
  return {
    ...(appearance === undefined ? {} : { appearance }),
    ...(theme === undefined ? {} : { theme }),
    ...(tabStyle === undefined ? {} : { tabStyle }),
  };
};
