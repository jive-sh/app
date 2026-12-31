import { Option } from "effect";
import { useAppearance } from ".";
import { Text } from "./components";
import { compactFontSize, tabShare } from "./tabShare";
import { XStack } from "./tamagui";
import { RADIUS_SMALL, WEIGHT_STRONG, WEIGHT_TEXT } from "./shape";

interface PlainTab {
  readonly key: string;
  readonly label: string;
  readonly selected: boolean;
  readonly onPress: () => void;
}
export interface StripTab extends PlainTab {
  readonly maybeDetail: Option.Option<string>;
  /** Whether the list is open that this tab drops, none on a tab without one. */
  readonly maybeOpen: Option.Option<boolean>;
}
/** A tab that is its name and nothing more. */
export const plainTab = (tab: PlainTab): StripTab => ({ ...tab, maybeDetail: Option.none(), maybeOpen: Option.none() });

const nameOf = ({ label, maybeDetail }: StripTab): string => Option.match(maybeDetail, { onNone: () => label, onSome: (detail) => label + " " + detail });

/** A flat strip's height, its tabs' names on one line. A boxed strip is lower. */
export const TAB_STRIP_HEIGHT = 44;

/**
 * One level of tabs: a strip across the whole screen that its tabs fill edge to edge, in the style chosen in Preferences.
 * Flat: the selected tab is bold with a bar under it. Boxed, ozy-app's: each tab is a box, the selected one filled in the
 * text's colour and bold. Either way it differs from the others in shape or filling and in weight, never in colour alone.
 * This is the only place the look of a tab is written.
 */
export function TabStrip({
  label,
  tabs,
  first,
  compact,
}: {
  readonly label: string;
  readonly tabs: ReadonlyArray<StripTab>;
  /** Whether this is the strip at the top, which the boxed style gives room above its boxes. */
  readonly first: boolean;
  /** Gives longer labels room on small screens. */
  readonly compact: boolean;
}) {
  const { tabStyle } = useAppearance();
  const boxed = tabStyle === "boxed";
  const fontSize = compact ? compactFontSize(tabs.map(nameOf)) : 14;
  return (
    <XStack role="tablist" aria-label={label} self="stretch" bg="strip-background" {...(boxed ? { px: 4, pb: 4, pt: first ? 4 : 0 } : {})}>
      {tabs.map((tab) => (
        <XStack
          key={tab.key}
          role="tab"
          tabIndex={0}
          aria-label={nameOf(tab)}
          aria-selected={tab.selected}
          {...Option.match(tab.maybeOpen, { onNone: () => ({}), onSome: (open) => ({ "aria-expanded": open }) })}
          onPress={tab.onPress}
          cursor="pointer"
          flex={tabShare({ label: nameOf(tab), tabs: tabs.length, style: tabStyle })}
          items="center"
          justify="center"
          {...(boxed
            ? { minH: 36, mx: tabs.length > 3 ? 2 : 4, px: compact ? 0 : 4, rounded: RADIUS_SMALL, bg: tab.selected ? "primary-background" : "tab-background" }
            : { minH: TAB_STRIP_HEIGHT, px: compact ? 2 : 6, borderBottomWidth: 3, borderColor: tab.selected ? "primary-background" : "strip-line" })}
        >
          <Text
            flex={1}
            text="center"
            fontSize={fontSize}
            fontWeight={tab.selected ? WEIGHT_STRONG : WEIGHT_TEXT}
            color={boxed ? (tab.selected ? "primary-color" : "color") : tab.selected ? "color" : "muted-color"}
          >
            {tab.label}
            {Option.match(tab.maybeDetail, {
              onNone: () => <></>,
              onSome: (detail) => (
                <Text
                  color={boxed && tab.selected ? "primary-color" : "muted-color"}
                  opacity={boxed && tab.selected ? 0.72 : 1}
                  fontWeight={WEIGHT_TEXT}
                >{` ${detail}`}</Text>
              ),
            })}
            {Option.match(tab.maybeOpen, { onNone: () => "", onSome: (open) => (open ? " ▴" : " ▾") })}
          </Text>
        </XStack>
      ))}
    </XStack>
  );
}
