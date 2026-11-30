import { Platform } from "react-native";
import { XStack } from "../theme/tamagui";
import { APPEARANCE_CHOICES, type AppearanceChoice } from "../appearanceChoice";
import { useAppearance } from "../theme";
import { ActionButton, Heading, Note, Panel } from "../theme/components";

const LABELS: Readonly<Record<AppearanceChoice, string>> = { system: "System", light: "Light", dark: "Dark" };

/**
 * "Appearance": System, Light or Dark, saved on this device. System follows the phone's or browser's setting. The
 * chosen one is filled and marked ✓, so it differs from the others in shape and symbol as well as lightness.
 */
export function AppearancePanel() {
  const { choice, choose } = useAppearance();
  return (
    <Panel>
      <Heading>Appearance</Heading>
      <XStack role="radiogroup" aria-label="Appearance" gap="2">
        {APPEARANCE_CHOICES.map((option) => {
          const chosen = option === choice;
          return (
            <ActionButton key={option} role="radio" checked={chosen} label={LABELS[option]} emphasis={chosen ? "primary" : "secondary"} size="small" onPress={() => choose(option)}>
              {chosen ? `✓ ${LABELS[option]}` : LABELS[option]}
            </ActionButton>
          );
        })}
      </XStack>
      <Note>System follows {Platform.OS === "web" ? "your browser's" : "your phone's"} light or dark setting. Saved on this device.</Note>
    </Panel>
  );
}
