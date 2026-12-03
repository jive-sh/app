import { useAppearance } from ".";
import { Text } from "./components";
import { tabShare } from "./tabShare";
import { XStack } from "./tamagui";
import { RADIUS_SMALL, WEIGHT_STRONG, WEIGHT_TEXT } from "./shape";

export interface StripTab {
  readonly key: string;
  readonly label: string;
  readonly detail?: string;
  readonly selected: boolean;
  /** Set on a tab that drops a list: whether the list is open. */
  readonly expanded?: boolean;
  readonly onPress: () => void;
}



/**
 * One level of tabs: a strip across the whole screen that its tabs fill edge to edge, in the style chosen in Preferences.
 * Flat: the selected tab is bold with a bar under it. Boxed, ozy-app's: each tab is a box, the selected one filled in the
 * text's colour and bold. Either way it differs from the others in shape or filling and in weight, never in colour alone.
 * This is the only place the look of a tab is written.
 */
export function TabStrip({ label, tabs, first, compact }: {
  readonly label: string;
  readonly tabs: ReadonlyArray<StripTab>;
  /** Whether this is the strip at the top, which the boxed style gives room above its boxes. */
  readonly first?: boolean;
  /** Gives longer labels room on small screens. */
  readonly compact?: boolean;
}) {
  const { tabStyle } = useAppearance();
  const boxed = tabStyle === "boxed";
  return (
    <XStack role="tablist" aria-label={label} self="stretch" bg="strip-background" {...(boxed ? { px: 4, pb: 4, pt: first === true ? 4 : 0 } : {})}>
      {tabs.map((tab) => (
        <XStack
          key={tab.key}
          role="tab"
          tabIndex={0}
          aria-label={tab.detail === undefined ? tab.label : tab.label + " " + tab.detail}
          aria-selected={tab.selected}
          {...(tab.expanded === undefined ? {} : { "aria-expanded": tab.expanded })}
          onPress={tab.onPress}
          cursor="pointer"
          flex={tabShare({ label: tab.label, tabs: tabs.length, style: tabStyle })}
          items="center"
          justify="center"
          {...(boxed
            ? { minH: 36, mx: tabs.length > 3 ? 2 : 4, px: compact ? 0 : 4, rounded: RADIUS_SMALL, bg: tab.selected ? "primary-background" : "tab-background" }
            : { minH: 44, px: compact ? 2 : 6, borderBottomWidth: 3, borderColor: tab.selected ? "primary-background" : "strip-line" })}
        >
          <Text
            flex={1}
            text="center"
            fontSize={compact ? 13 : 14}
            fontWeight={tab.selected ? WEIGHT_STRONG : WEIGHT_TEXT}
            color={boxed ? (tab.selected ? "primary-color" : "color") : (tab.selected ? "color" : "muted-color")}
          >
            {tab.label}
            {tab.detail === undefined ? null : <Text color={boxed && tab.selected ? "primary-color" : "muted-color"}
              opacity={boxed && tab.selected ? 0.72 : 1} fontWeight={WEIGHT_TEXT}>{` ${tab.detail}`}</Text>}
            {tab.expanded === undefined ? null : tab.expanded ? " ▴" : " ▾"}
          </Text>
        </XStack>
      ))}
    </XStack>
  );
}
