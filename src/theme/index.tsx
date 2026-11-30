import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { useColorScheme } from "react-native";
import { tamaguiConfig } from "../../tamagui.config";
import { appearanceChoiceStore, type AppearanceChoice } from "../appearanceChoice";
import type { ThemeName } from "./palettes";
import { TamaguiProvider } from "./tamagui";

export type { ThemeName } from "./palettes";

interface Appearance {
  readonly choice: AppearanceChoice;
  /** Saves the choice on this device and redraws every page in it. */
  readonly choose: (choice: AppearanceChoice) => void;
  /** The Tamagui theme every page is drawn in. */
  readonly themeName: ThemeName;
}

const AppearanceContext = createContext<Appearance | undefined>(undefined);

/**
 * Draws every page in Tamagui's light or dark theme (`tamagui.config.ts`): the one the person chose
 * (`appearanceChoice`), or with `system` the phone's or browser's own, light when it reports none. The saved choice is
 * read once at start, and the pages draw in the system's theme until it arrives.
 */
export function ThemeProvider({ children }: { readonly children: ReactNode }) {
  const systemScheme = useColorScheme();
  const [choice, setChoice] = useState<AppearanceChoice>("system");

  useEffect(() => {
    let current = true;
    appearanceChoiceStore.read().then((saved) => { if (current) setChoice(saved); }, () => undefined);
    return () => { current = false; };
  }, []);

  const choose = useCallback((chosen: AppearanceChoice) => {
    setChoice(chosen);
    void appearanceChoiceStore.save(chosen);
  }, []);

  const appearance = useMemo<Appearance>(() => {
    const themeName: ThemeName = choice === "system" ? (systemScheme === "dark" ? "dark" : "light") : choice;
    return { choice, choose, themeName };
  }, [choice, choose, systemScheme]);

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
