import { APPEARANCE_CHOICES, LOOK_NAMES, TAB_STYLES } from "@jive-sh/server-client";
import { Array as Arr, Option } from "effect";

export { APPEARANCE_CHOICES, LOOK_NAMES, TAB_STYLES };

/** Which theme every page is drawn in: the phone's or browser's own (`system`), or always light or always dark. */
export type AppearanceChoice = (typeof APPEARANCE_CHOICES)[number];

/** Which theme the pages are drawn in (`theme/palettes.ts`). */
export type LookName = (typeof LOOK_NAMES)[number];

/** How tabs look, as the person chooses it in Preferences: `flat`, or `boxed` as in ozy-app. */
export type TabStyle = (typeof TAB_STYLES)[number];

export interface Preferences {
  readonly appearance: AppearanceChoice;
  readonly theme: LookName;
  readonly tabStyle: TabStyle;
}

/** One preference as a person changes it, in the shape the server takes. */
export type PreferenceChange = Pick<Preferences, "appearance"> | Pick<Preferences, "theme"> | Pick<Preferences, "tabStyle">;

/** What was saved, none for what the person never chose. */
export interface SavedPreferences {
  readonly maybeAppearance: Option.Option<AppearanceChoice>;
  readonly maybeTheme: Option.Option<LookName>;
  readonly maybeTabStyle: Option.Option<TabStyle>;
}

/** The same, as it was read: any text. */
export interface StoredPreferences {
  readonly maybeAppearance: Option.Option<string>;
  readonly maybeTheme: Option.Option<string>;
  readonly maybeTabStyle: Option.Option<string>;
}

export const DEFAULT_PREFERENCES = { appearance: "system", theme: "ink", tabStyle: "flat" } as const satisfies Preferences;

const findAmong =
  <Choice extends string>(choices: ReadonlyArray<Choice>) =>
  (text: string) =>
    Arr.findFirst(choices, (choice) => choice === text);

/** A text that is no choice of this version counts as none. */
export const readPreferences = ({ maybeAppearance, maybeTheme, maybeTabStyle }: StoredPreferences): SavedPreferences => ({
  maybeAppearance: Option.flatMap(maybeAppearance, findAmong(APPEARANCE_CHOICES)),
  maybeTheme: Option.flatMap(maybeTheme, findAmong(LOOK_NAMES)),
  maybeTabStyle: Option.flatMap(maybeTabStyle, findAmong(TAB_STYLES)),
});

export const withDefaults = ({ maybeAppearance, maybeTheme, maybeTabStyle }: SavedPreferences): Preferences => ({
  appearance: Option.getOrElse(maybeAppearance, () => DEFAULT_PREFERENCES.appearance),
  theme: Option.getOrElse(maybeTheme, () => DEFAULT_PREFERENCES.theme),
  tabStyle: Option.getOrElse(maybeTabStyle, () => DEFAULT_PREFERENCES.tabStyle),
});
