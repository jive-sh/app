import { APPEARANCE_CHOICES, type AppearanceChoice } from "../appearanceChoice";
import { useAppearance } from "../theme";
import { Segmented, Setting } from "../theme/rows";

const LABELS: Readonly<Record<AppearanceChoice, string>> = { system: "System", light: "Light", dark: "Dark" };

/** "Appearance": System, Light or Dark, saved on this device. System follows the phone's or browser's setting. */
export function AppearanceSetting() {
  const { choice, choose } = useAppearance();
  return (
    <Setting name="Appearance">
      <Segmented name="Appearance" options={APPEARANCE_CHOICES.map((option) => ({ option, label: LABELS[option] }))} chosen={choice} onChoose={choose} />
    </Setting>
  );
}
