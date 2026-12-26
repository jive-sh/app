import { Option } from "effect";
import { createContext, useContext, useMemo } from "react";
import { tamaguiConfig } from "../../tamagui.config";
import type { AppearanceChoice, PreferenceChange, Preferences, TabStyle } from "../preferences";
import { LOOKS, type LookName, type Palette, type Scheme } from "./palettes";
import { LookTheme } from "./LookTheme";
import { useSystemScheme } from "./systemScheme";
import { TamaguiProvider } from "./tamagui";
import type { Content } from "./content";

export type { LookName, Palette, Scheme } from "./palettes";

interface Appearance {
  readonly choice: AppearanceChoice;
  /** Redraws every page in the choice and saves it to the account. */
  readonly choose: (choice: AppearanceChoice) => void;
  readonly scheme: Scheme;
  readonly look: LookName;
  readonly chooseLook: (look: LookName) => void;
  readonly palette: Palette;
  readonly tabStyle: TabStyle;
  readonly chooseTabStyle: (tabStyle: TabStyle) => void;
  readonly maybeProblem: Option.Option<string>;
}

const AppearanceContext = createContext(Option.none<Appearance>());

/**
 * Draws every page in Tamagui's light or dark theme (`tamagui.config.ts`): the one the person chose
 * (`preferences`), or with `system` the phone's or browser's own, light when it reports none.
 */
export function ThemeProvider({
  children,
  preferences,
}: {
  readonly children: Content;
  readonly preferences: { readonly values: Preferences; readonly choose: (change: PreferenceChange) => void; readonly maybeProblem: Option.Option<string> };
}) {
  const systemScheme: Scheme = Option.contains(useSystemScheme(), "dark") ? "dark" : "light";
  const { appearance: choice, theme: look, tabStyle } = preferences.values;
  const { choose, maybeProblem } = preferences;
  const scheme = choice === "system" ? systemScheme : choice;

  const maybeAppearance = useMemo(
    () =>
      Option.some<Appearance>({
        choice,
        choose: (appearance) => choose({ appearance }),
        scheme,
        look,
        chooseLook: (theme) => choose({ theme }),
        palette: LOOKS[look].palettes[scheme],
        tabStyle,
        chooseTabStyle: (tabStyle) => choose({ tabStyle }),
        maybeProblem,
      }),
    [choice, choose, scheme, look, tabStyle, maybeProblem],
  );

  return (
    <AppearanceContext.Provider value={maybeAppearance}>
      <TamaguiProvider config={tamaguiConfig} defaultTheme={scheme}>
        <LookTheme look={look} scheme={scheme}>
          {children}
        </LookTheme>
      </TamaguiProvider>
    </AppearanceContext.Provider>
  );
}

export const useAppearance = (): Appearance =>
  Option.getOrThrowWith(useContext(AppearanceContext), () => new Error("useAppearance is used outside ThemeProvider; App renders every page inside one"));
