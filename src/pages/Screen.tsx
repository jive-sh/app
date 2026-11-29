import type { ReactNode } from "react";
import { Platform, StatusBar } from "react-native";
import { ScrollView, Text, YStack } from "tamagui";
import { runningVersion, runningVersionText } from "../runningVersion";
import { useAppearance, type ThemeName } from "../theme";

/** Room for the status bar, which Android draws over the page. */
const TOP_INSET = Platform.OS === "android" ? (typeof StatusBar.currentHeight === "number" ? StatusBar.currentHeight : 24) + 16 : 24;

/** The status bar's icons: dark on the light theme, light on the dark theme. */
const STATUS_BAR_STYLES: Readonly<Record<ThemeName, "dark-content" | "light-content">> = { light: "dark-content", dark: "light-content" };

/**
 * What every page is drawn in: the theme's background behind the whole screen and the status bar, a scrolling page,
 * and at its bottom the line naming the code that runs (`runningVersion`), so a person sees whether an over-the-air
 * update reached the app.
 */
export function Screen({ children }: { readonly children: ReactNode }) {
  const { themeName } = useAppearance();
  return (
    <YStack flex={1} bg="background">
      <StatusBar barStyle={STATUS_BAR_STYLES[themeName]} />
      <ScrollView contentContainerStyle={{ flexGrow: 1, paddingTop: TOP_INSET }}>
        {children}
        <Text aria-label="Version" select="text" color="muted-color" fontSize={12} pb="8" px="6" pt="4" text="center">
          {runningVersionText(runningVersion)}
        </Text>
      </ScrollView>
    </YStack>
  );
}
