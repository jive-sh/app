import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { useColorScheme } from "react-native";
import { appearanceChoiceStore, type AppearanceChoice } from "../appearanceChoice";
import { PALETTES, type Palette, type ThemeName } from "./palettes";
import { stylesFor, type Styles } from "./styles";

export type { Palette, ThemeName } from "./palettes";

const STYLES: Readonly<Record<ThemeName, Styles>> = { light: stylesFor(PALETTES.light), dark: stylesFor(PALETTES.dark) };

interface Theme {
  readonly choice: AppearanceChoice;
  /** Saves the choice on this device and redraws every page in it. */
  readonly choose: (choice: AppearanceChoice) => void;
  readonly name: ThemeName;
  readonly palette: Palette;
  readonly styles: Styles;
}

const ThemeContext = createContext<Theme | undefined>(undefined);

/**
 * The theme every page draws in: the one the person chose (`appearanceChoice`), or with `system` the phone's or
 * browser's own, light when it reports none. The saved choice is read once at start, and the pages draw in the
 * system's theme until it arrives.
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

  const theme = useMemo<Theme>(() => {
    const name: ThemeName = choice === "system" ? (systemScheme === "dark" ? "dark" : "light") : choice;
    return { choice, choose, name, palette: PALETTES[name], styles: STYLES[name] };
  }, [choice, choose, systemScheme]);

  return <ThemeContext.Provider value={theme}>{children}</ThemeContext.Provider>;
}

export function useTheme(): Theme {
  const theme = useContext(ThemeContext);
  if (theme === undefined) throw new Error("useTheme is used outside ThemeProvider; App renders every page inside one");
  return theme;
}

export const useStyles = (): Styles => useTheme().styles;
