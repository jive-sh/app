import { Text } from "./components";
import { XStack } from "./tamagui";

export interface StripTab {
  readonly key: string;
  readonly label: string;
  readonly selected: boolean;
  /** Set on a tab that drops a list: whether the list is open. */
  readonly expanded?: boolean;
  readonly onPress: () => void;
}

/**
 * One level of tabs: a strip across the whole screen that its tabs fill edge to edge. The selected tab is bold with a
 * bar under it, so it differs from the others in shape and weight as well as lightness. This is the only place the look
 * of a tab is written.
 */
export function TabStrip({ label, tabs }: { readonly label: string; readonly tabs: ReadonlyArray<StripTab> }) {
  return (
    <XStack role="tablist" aria-label={label} self="stretch" bg="strip-background">
      {tabs.map((tab) => (
        <XStack
          key={tab.key}
          role="tab"
          tabIndex={0}
          aria-label={tab.label}
          aria-selected={tab.selected}
          {...(tab.expanded === undefined ? {} : { "aria-expanded": tab.expanded })}
          onPress={tab.onPress}
          cursor="pointer"
          flex={1}
          items="center"
          justify="center"
          minH={44}
          px="2"
          borderBottomWidth={3}
          borderColor={tab.selected ? "primary-background" : "strip-line"}
        >
          <Text flex={1} text="center" color={tab.selected ? "color" : "muted-color"} fontSize={16} fontWeight={tab.selected ? "700" : "400"} numberOfLines={1}>
            {tab.expanded === undefined ? tab.label : `${tab.label} ${tab.expanded ? "▴" : "▾"}`}
          </Text>
        </XStack>
      ))}
    </XStack>
  );
}
