import { Option } from "effect";
import { useWindowDimensions } from "react-native";
import { Text } from "./components";
import { WEIGHT_STRONG, WEIGHT_TEXT } from "./shape";
import { TabStrip } from "./TabStrip";
import { ScrollView, XStack } from "./tamagui";

export interface DropdownOption {
  readonly key: string;
  readonly label: string;
  readonly maybeDetail: Option.Option<string>;
  readonly selected: boolean;
  /** Drawn in the strong colour, for one that does something else than choosing. */
  readonly accent: boolean;
  readonly onPress: () => void;
}

export function DropdownSelectionMark({ selected }: { readonly selected: boolean }) {
  return <XStack aria-hidden w={8} h={8} shrink={0} bg={selected ? "primary-background" : "transparent"} />;
}

/** The website's header, two strips of tabs and one line of the page: what a dropped list leaves room for in a short window. */
const ROOM_BESIDE_LIST = 200;

export function Dropdown({
  label,
  listLabel,
  shown,
  maybeShownDetail,
  open,
  onToggle,
  options,
}: {
  readonly label: string;
  readonly listLabel: string;
  readonly shown: string;
  readonly maybeShownDetail: Option.Option<string>;
  readonly open: boolean;
  readonly onToggle: () => void;
  readonly options: ReadonlyArray<DropdownOption>;
}) {
  const { height } = useWindowDimensions();
  return (
    <>
      <TabStrip
        label={label}
        first={false}
        compact={false}
        tabs={[{ key: label, label: shown, maybeDetail: maybeShownDetail, selected: true, maybeOpen: Option.some(open), onPress: onToggle }]}
      />
      {open && (
        <ScrollView role="list" aria-label={listLabel} bg="strip-background" maxH={Math.max(138, Math.min(height / 2, height - ROOM_BESIDE_LIST))}>
          {options.map(({ key, label, maybeDetail, selected, accent, onPress }) => (
            <XStack
              key={key}
              role="button"
              tabIndex={0}
              aria-pressed={selected}
              aria-label={Option.match(maybeDetail, { onNone: () => label, onSome: (detail) => label + " " + detail })}
              onPress={onPress}
              cursor="pointer"
              items="center"
              gap="2"
              minH={46}
              px="4"
              borderBottomWidth={1}
              borderColor="line-color"
            >
              <DropdownSelectionMark selected={selected} />
              <XStack shrink={1} items="center" flexWrap="wrap" columnGap="2">
                <Text shrink={1} color={accent ? "primary-background" : "color"} fontSize={16} fontWeight={selected ? WEIGHT_STRONG : WEIGHT_TEXT}>
                  {label}
                </Text>
                {Option.match(maybeDetail, {
                  onNone: () => <></>,
                  onSome: (detail) => (
                    <Text color="muted-color" fontSize={14}>
                      {detail}
                    </Text>
                  ),
                })}
              </XStack>
            </XStack>
          ))}
        </ScrollView>
      )}
    </>
  );
}
