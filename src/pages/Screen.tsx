import type { ReactNode } from "react";
import { ScrollView, StatusBar, Text, View } from "react-native";
import { runningVersion, runningVersionText } from "../runningVersion";
import { useTheme } from "../theme";

/**
 * What every page is drawn in: the theme's background behind the whole screen and the status bar, a scrolling page,
 * and at its bottom the line naming the code that runs (`runningVersion`), so a person sees whether an over-the-air
 * update reached the app.
 */
export function Screen({ children }: { readonly children: ReactNode }) {
  const { palette, styles } = useTheme();
  return (
    <View style={styles.screen}>
      <StatusBar barStyle={palette.statusBarStyle} />
      <ScrollView contentContainerStyle={styles.scrollContent}>
        {children}
        <Text accessibilityLabel="Version" selectable style={styles.versionLine}>{runningVersionText(runningVersion)}</Text>
      </ScrollView>
    </View>
  );
}
