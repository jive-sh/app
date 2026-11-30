import { TAB_STYLES, type TabStyle } from "../preferences";
import { useAppearance } from "../theme";
import { PageColumn, Row, Segmented, Setting } from "../theme/rows";
import { AppearanceSetting } from "./AppearanceSetting";
import { ThemePicker } from "./ThemePicker";

const LABELS: Readonly<Record<TabStyle, string>> = { flat: "Flat", boxed: "Boxed" };

/** Account, Preferences: how the tabs look and the theme, kept on this device and applied at once. */
export function PreferencesPage() {
  const { tabStyle, chooseTabStyle } = useAppearance();
  return (
    <PageColumn>
      <Row role="group" aria-label="Tab style">
        <Setting name="Tab style">
          <Segmented name="Tab style" options={TAB_STYLES.map((option) => ({ option, label: LABELS[option] }))} chosen={tabStyle} onChoose={chooseTabStyle} />
        </Setting>
      </Row>
      <Row role="group" aria-label="Appearance">
        <AppearanceSetting />
        <ThemePicker />
      </Row>
    </PageColumn>
  );
}
