import { TAB_STYLES, type TabStyle } from "../preferences";
import { useAppearance } from "../theme";
import { PageColumn, Row, Segmented, Setting } from "../theme/rows";
import { AppearanceSetting } from "./AppearanceSetting";
import type { Account } from "../session";
import { ThemePicker } from "./ThemePicker";
import { UsernameSetting } from "./UsernameSetting";

const LABELS: Readonly<Record<TabStyle, string>> = { flat: "Flat", boxed: "Boxed" };

/** Account, Preferences: the account's username, and how the tabs look and the theme, kept on this device and applied at once. */
export function PreferencesPage({ account }: { readonly account: Account }) {
  const { tabStyle, chooseTabStyle } = useAppearance();
  return (
    <PageColumn>
      <Row role="group" aria-label="Account name"><UsernameSetting account={account} /></Row>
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
