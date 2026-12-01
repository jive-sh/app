import { createContext, useContext, useMemo, type ReactNode } from "react";
import { useColorScheme } from "react-native";
import { tamaguiConfig } from "../../tamagui.config";
import { appearanceStore, lookStore, tabStyleStore, type AppearanceChoice, type TabStyle } from "../preferences";
import { useSavedChoice } from "../savedChoice/useSavedChoice";
import { LOOKS, type LookName, type Palette, type Scheme } from "./palettes";
import { LookTheme } from "./LookTheme";
import { TamaguiProvider } from "./tamagui";

export type { LookName, Palette, Scheme } from "./palettes";

interface Appearance {
  readonly choice: AppearanceChoice;
  /** Saves the choice on this device and redraws every page in it. */
  readonly choose: (choice: AppearanceChoice) => void;
  readonly scheme: Scheme;
  readonly look: LookName;
  /** Saves the theme on this device and redraws every page in it. */
  readonly chooseLook: (look: LookName) => void;
  readonly palette: Palette;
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
export function ThemeProvider({ children, signedIn }: { readonly children: ReactNode; readonly signedIn: boolean }) {
  const systemScheme = useColorScheme();
  const { choice: savedAppearance, choose } = useSavedChoice(appearanceStore);
  const { choice: savedLook, choose: chooseLook } = useSavedChoice(lookStore);
  const { choice: savedTabStyle, choose: chooseTabStyle } = useSavedChoice(tabStyleStore);
  const choice = signedIn ? savedAppearance : appearanceStore.fallback;
  const look = signedIn ? savedLook : lookStore.fallback;
  const tabStyle = signedIn ? savedTabStyle : tabStyleStore.fallback;

  const appearance = useMemo<Appearance>(() => {
    const scheme: Scheme = choice === "system" ? (systemScheme === "dark" ? "dark" : "light") : choice;
    return { choice, choose, scheme, look, chooseLook, palette: LOOKS[look].palettes[scheme], tabStyle, chooseTabStyle };
  }, [choice, choose, systemScheme, look, chooseLook, tabStyle, chooseTabStyle]);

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
