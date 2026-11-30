import Constants from "expo-constants";
import { createContext, useContext, type ReactNode } from "react";
import { Platform, StatusBar } from "react-native";
import { updateStatusText, useAppUpdate } from "../appUpdate";
import { topInset } from "../insets/topInset";
import { runningVersion, runningVersionText } from "../runningVersion";
import { useAppearance, type ThemeName } from "../theme";
import { Text } from "../theme/components";
import { ScrollView, YStack } from "../theme/tamagui";

/**
 * Android draws the app under its status bar and its navigation bar. React Native reports the status bar's height and
 * not the navigation bar's, so the bottom is the tallest one, three buttons (48); the gesture bar is shorter.
 */
const TOP_INSET = Platform.OS === "android" ? topInset({ fromWindow: StatusBar.currentHeight, fromResources: Constants.statusBarHeight }) : 0;
const BOTTOM_INSET = Platform.OS === "android" ? 48 : 0;

/** The status bar's icons: dark on the light theme, light on the dark theme. */
const STATUS_BAR_STYLES: Readonly<Record<ThemeName, "dark-content" | "light-content">> = { light: "dark-content", dark: "light-content" };

const VersionTextContext = createContext("");

/**
 * What every page is drawn in: the theme's background behind the whole screen and Android's bars. It keeps the app on
 * its newest version (`appUpdate`), so it is drawn once and stays while the page inside it changes.
 */
export function Screen({ children }: { readonly children: ReactNode }) {
  const { themeName } = useAppearance();
  const updateText = updateStatusText(useAppUpdate(themeName));
  const version = runningVersionText(runningVersion);
  return (
    <VersionTextContext.Provider value={updateText === undefined ? version : `${version} · ${updateText}`}>
      <YStack flex={1} bg="background" pb={BOTTOM_INSET}>
        <StatusBar barStyle={STATUS_BAR_STYLES[themeName]} />
        {children}
      </YStack>
    </VersionTextContext.Provider>
  );
}

/**
 * A page: an optional header that stays at the top, under Android's status bar, and content that scrolls below it. The
 * page ends with the line naming the code that runs (`runningVersion`) and, in the app, what it is doing about a newer
 * version.
 */
export function Page({ header, children }: { readonly header?: ReactNode; readonly children: ReactNode }) {
  const versionText = useContext(VersionTextContext);
  return (
    <>
      <YStack pt={TOP_INSET} bg={header === undefined ? "background" : "strip-background"}>{header}</YStack>
      <ScrollView flex={1} keyboardShouldPersistTaps="handled" contentContainerStyle={{ flexGrow: 1 }}>
        <YStack grow={1} shrink={0}>{children}</YStack>
        <Text aria-label="Version" select="text" color="muted-color" fontSize={12} pb="6" px="6" pt="4" text="center">{versionText}</Text>
      </ScrollView>
    </>
  );
}
