import { savedChoice } from "./savedChoice";
import { LOOK_NAMES, type LookName } from "./theme/palettes";

/** Which theme every page is drawn in: the phone's or browser's own (`system`), or always light or always dark. */
export type AppearanceChoice = "system" | "light" | "dark";
export const APPEARANCE_CHOICES: ReadonlyArray<AppearanceChoice> = ["system", "light", "dark"];
export const APPEARANCE = { choices: APPEARANCE_CHOICES, fallback: "system" } as const;
export const appearanceStore = savedChoice<AppearanceChoice>({ key: "jive.appearance", ...APPEARANCE });

/** Which theme the pages are drawn in (`theme/palettes.ts`). */
export const LOOK = { choices: LOOK_NAMES, fallback: "ink" } as const;
export const lookStore = savedChoice<LookName>({ key: "jive.theme", ...LOOK });

/** How tabs look (Alex, 2026-11-30: "let's go with B for now. honestly make it a configurable thing in Preferences under Account"): B is `flat`, A, ozy-app's, is `boxed`. */
export type TabStyle = "flat" | "boxed";
export const TAB_STYLES: ReadonlyArray<TabStyle> = ["flat", "boxed"];
export const TAB_STYLE = { choices: TAB_STYLES, fallback: "flat" } as const;
export const tabStyleStore = savedChoice<TabStyle>({ key: "jive.tabStyle", ...TAB_STYLE });
