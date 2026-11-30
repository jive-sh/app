import { Platform, Pressable, Text, View } from "react-native";
import { APPEARANCE_CHOICES, type AppearanceChoice } from "../appearanceChoice";
import { useTheme } from "../theme";

const LABELS: Readonly<Record<AppearanceChoice, string>> = { system: "System", light: "Light", dark: "Dark" };

/**
 * "Appearance": System, Light or Dark, saved on this device. System follows the phone's or browser's setting. The
 * chosen one is filled and marked ✓, so it differs from the others in shape and symbol as well as lightness.
 */
export function AppearancePanel() {
  const { choice, choose, styles } = useTheme();
  return (
    <View style={styles.panel}>
      <Text style={styles.handle}>Appearance</Text>
      <View role="radiogroup" accessibilityLabel="Appearance" style={styles.segments}>
        {APPEARANCE_CHOICES.map((option) => {
          const chosen = option === choice;
          return (
            <Pressable
              key={option}
              role="radio"
              aria-checked={chosen}
              accessibilityLabel={LABELS[option]}
              style={chosen ? styles.smallPrimary : styles.smallSecondary}
              onPress={() => choose(option)}
            >
              <Text style={chosen ? styles.smallPrimaryLabel : styles.smallSecondaryLabel}>{chosen ? `✓ ${LABELS[option]}` : LABELS[option]}</Text>
            </Pressable>
          );
        })}
      </View>
      <Text style={styles.note}>System follows {Platform.OS === "web" ? "your browser's" : "your phone's"} light or dark setting. Saved on this device.</Text>
    </View>
  );
}
