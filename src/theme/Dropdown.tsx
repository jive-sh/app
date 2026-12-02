import { useWindowDimensions } from "react-native";
import { Text } from "./components";
import { WEIGHT_STRONG, WEIGHT_TEXT } from "./shape";
import { TabStrip } from "./TabStrip";
import { ScrollView, XStack } from "./tamagui";

export interface DropdownOption {
  readonly key: string;
  readonly label: string;
  readonly selected?: boolean;
  readonly onPress: () => void;
}

export function Dropdown({ label, listLabel, shown, open, onToggle, options }: {
  readonly label: string;
  readonly listLabel: string;
  readonly shown: string;
  readonly open: boolean;
  readonly onToggle: () => void;
  readonly options: ReadonlyArray<DropdownOption>;
}) {
  const { height } = useWindowDimensions();
  return (
    <>
      <TabStrip label={label} tabs={[{ key: label, label: shown, selected: true, expanded: open, onPress: onToggle }]} />
      {open ? (
        <ScrollView role="list" aria-label={listLabel} bg="strip-background" maxH={Math.max(138, height / 2)}>
          {options.map(({ key, label, selected, onPress }) => (
            <XStack key={key} role="button" tabIndex={0} aria-label={label} onPress={onPress} cursor="pointer" items="center" minH={46} px="4" borderBottomWidth={1} borderColor="line-color">
              <Text shrink={1} fontSize={16} fontWeight={selected ? WEIGHT_STRONG : WEIGHT_TEXT}>{selected ? "✓ " + label : label}</Text>
            </XStack>
          ))}
        </ScrollView>
      ) : null}
    </>
  );
}
