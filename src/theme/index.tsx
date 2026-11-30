import { createContext, useContext, useMemo, type ReactNode } from "react";
import { useColorScheme } from "react-native";
import { tamaguiConfig } from "../../tamagui.config";
import { appearanceStore, tabStyleStore, type AppearanceChoice, type TabStyle } from "../preferences";
import { useSavedChoice } from "../savedChoice/useSavedChoice";
import type { ThemeName } from "./palettes";
import { TamaguiProvider } from "./tamagui";

export type { ThemeName } from "./palettes";

interface Appearance {
  readonly choice: AppearanceChoice;
  /** Saves the choice on this device and redraws every page in it. */
  readonly choose: (choice: AppearanceChoice) => void;
  /** The Tamagui theme every page is drawn in. */
  readonly themeName: ThemeName;
  readonly tabStyle: TabStyle;
  /** Saves the tab style on this device and redraws the tabs in it. */
  readonly chooseTabStyle: (tabStyle: TabStyle) => void;
}

const AppearanceContext = createContext<Appearance | undefined>(undefined);

/**
 * Draws every page in Tamagui's light or dark theme (`tamagui.config.ts`): the one the person chose
 * (`preferences`), or with `system` the phone's or browser's own, light when it reports none. The saved choice is
 * read once at start, and the pages draw in the system's theme until it arrives.
 */
export function ThemeProvider({ children }: { readonly children: ReactNode }) {
  const systemScheme = useColorScheme();
  const { choice, choose } = useSavedChoice(appearanceStore);
  const { choice: tabStyle, choose: chooseTabStyle } = useSavedChoice(tabStyleStore);

  const appearance = useMemo<Appearance>(() => {
    const themeName: ThemeName = choice === "system" ? (systemScheme === "dark" ? "dark" : "light") : choice;
    return { choice, choose, themeName, tabStyle, chooseTabStyle };
  }, [choice, choose, systemScheme, tabStyle, chooseTabStyle]);

  return (
    <AppearanceContext.Provider value={appearance}>
      <TamaguiProvider config={tamaguiConfig} defaultTheme={appearance.themeName}>{children}</TamaguiProvider>
    </AppearanceContext.Provider>
  );
}

export function useAppearance(): Appearance {
  const appearance = useContext(AppearanceContext);
  if (appearance === undefined) throw new Error("useAppearance is used outside ThemeProvider; App renders every page inside one");
  return appearance;
}
