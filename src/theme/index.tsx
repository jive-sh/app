import { createContext, useContext, useMemo, type ReactNode } from "react";
import { useColorScheme } from "react-native";
import { tamaguiConfig } from "../../tamagui.config";
import { DEFAULT_PREFERENCES, type AppearanceChoice, type Preferences, type TabStyle } from "../preferences";
import { LOOKS, type LookName, type Palette, type Scheme } from "./palettes";
import { LookTheme } from "./LookTheme";
import { TamaguiProvider } from "./tamagui";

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
  readonly problem?: string | undefined;
}

const AppearanceContext = createContext<Appearance | undefined>(undefined);

/**
 * Draws every page in Tamagui's light or dark theme (`tamagui.config.ts`): the one the person chose
 * (`preferences`), or with `system` the phone's or browser's own, light when it reports none.
 */
export function ThemeProvider({ children, preferences }: {
  readonly children: ReactNode;
  readonly preferences: { readonly values: Preferences; readonly choose: (changes: Preferences) => void; readonly problem?: string | undefined };
}) {
  const systemScheme = useColorScheme();
  const { appearance: choice, theme: look, tabStyle } = { ...DEFAULT_PREFERENCES, ...preferences.values };
  const { choose, problem } = preferences;

  const appearance = useMemo<Appearance>(() => {
    const scheme: Scheme = choice === "system" ? (systemScheme === "dark" ? "dark" : "light") : choice;
    return {
      choice, choose: (appearance) => choose({ appearance }), scheme, look,
      chooseLook: (theme) => choose({ theme }), palette: LOOKS[look].palettes[scheme],
      tabStyle, chooseTabStyle: (tabStyle) => choose({ tabStyle }), problem,
    };
  }, [choice, choose, systemScheme, look, tabStyle, problem]);

  return (
    <AppearanceContext.Provider value={appearance}>
      <TamaguiProvider config={tamaguiConfig} defaultTheme={appearance.scheme}>
        <LookTheme look={look} scheme={appearance.scheme}>{children}</LookTheme>
      </TamaguiProvider>
    </AppearanceContext.Provider>
  );
}

export function useAppearance(): Appearance {
  const appearance = useContext(AppearanceContext);
  if (appearance === undefined) throw new Error("useAppearance is used outside ThemeProvider; App renders every page inside one");
  return appearance;
}
