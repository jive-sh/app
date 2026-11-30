import { useEffect, useState, type ReactNode } from "react";
import { Keyboard, Platform, StatusBar } from "react-native";
import { runningVersion, runningVersionText } from "../runningVersion";
import { useAppearance, type ThemeName } from "../theme";
import { Text } from "../theme/components";
import { ScrollView, YStack } from "../theme/tamagui";

/**
 * Android draws the app under its status bar and its navigation bar. React Native reports the status bar's height and
 * not the navigation bar's, so the bottom is the tallest one, three buttons (48); the gesture bar is shorter.
 */
const TOP_INSET = Platform.OS === "android" ? (typeof StatusBar.currentHeight === "number" ? StatusBar.currentHeight : 24) : 0;
const BOTTOM_INSET = Platform.OS === "android" ? 48 : 0;

/**
 * How much of the screen Android's keyboard takes, 0 while it is closed. Android draws it over the app without
 * resizing the page, so the page makes the room itself, and its scroll view then brings the field being typed into view.
 */
function useKeyboardHeight(): number {
  const [height, setHeight] = useState(0);
  useEffect(() => {
    if (Platform.OS !== "android") return;
    const shown = Keyboard.addListener("keyboardDidShow", ({ endCoordinates }) => setHeight(endCoordinates.height));
    const hidden = Keyboard.addListener("keyboardDidHide", () => setHeight(0));
    return () => { shown.remove(); hidden.remove(); };
  }, []);
  return height;
}

/** The status bar's icons: dark on the light theme, light on the dark theme. */
const STATUS_BAR_STYLES: Readonly<Record<ThemeName, "dark-content" | "light-content">> = { light: "dark-content", dark: "light-content" };

/**
 * What every page is drawn in: the theme's background behind the whole screen and Android's bars, a page that scrolls
 * between those bars, and at its bottom the line naming the code that runs (`runningVersion`), so a person sees
 * whether an over-the-air update reached the app.
 */
export function Screen({ children }: { readonly children: ReactNode }) {
  const { themeName } = useAppearance();
  const keyboardHeight = useKeyboardHeight();
  return (
    <YStack flex={1} bg="background" pt={TOP_INSET} pb={keyboardHeight + BOTTOM_INSET}>
      <StatusBar barStyle={STATUS_BAR_STYLES[themeName]} />
      <ScrollView flex={1} keyboardShouldPersistTaps="handled" contentContainerStyle={{ flexGrow: 1, paddingTop: 24 }}>
        {children}
        <Text aria-label="Version" select="text" color="muted-color" fontSize={12} pb="8" px="6" pt="4" text="center">
          {runningVersionText(runningVersion)}
        </Text>
      </ScrollView>
    </YStack>
  );
}
