import { TAB_STYLES, type TabStyle } from "../preferences";
import { useAppearance } from "../theme";
import { ErrorText } from "../theme/components";
import { drawSome } from "../theme/drawSome";
import { PageColumn, Row, Segmented, Setting } from "../theme/rows";
import { AppearanceSetting } from "./AppearanceSetting";
import { ThemePicker } from "./ThemePicker";

const LABELS: Readonly<Record<TabStyle, string>> = { flat: "Flat", boxed: "Boxed" };

export function PreferencesPage() {
  const { tabStyle, chooseTabStyle, maybeProblem } = useAppearance();
  return (
    <PageColumn>
      {drawSome(maybeProblem, (problem) => (
        <Row>
          <ErrorText mt="0" text="left">
            {problem}
          </ErrorText>
        </Row>
      ))}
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
