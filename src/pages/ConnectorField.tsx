import { useState } from "react";
import { DropdownSelectionMark } from "../theme/Dropdown";
import { Text } from "../theme/components";
import { Dim } from "../theme/rows";
import { BORDER_WIDTH, RADIUS_CONTROL } from "../theme/shape";
import { XStack, YStack } from "../theme/tamagui";

export function ConnectorField({ name, showLabel = true, value, options, selected, onChoose }: {
  readonly name: string;
  readonly showLabel?: boolean;
  readonly value: string;
  readonly options: ReadonlyArray<{ readonly key: string; readonly label: string }>;
  readonly selected?: string;
  readonly onChoose: (key: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const expanded = open && options.length > 0;
  return <YStack gap="1">
    {showLabel ? <Dim>{name}</Dim> : null}
    <YStack borderWidth={BORDER_WIDTH} borderColor={expanded ? "primary-background" : "border-color"} rounded={RADIUS_CONTROL}>
      <XStack role="button" tabIndex={options.length > 0 ? 0 : undefined} aria-label={name} aria-disabled={options.length === 0} aria-expanded={expanded}
        onPress={options.length === 0 ? undefined : () => setOpen(!open)} cursor={options.length === 0 ? undefined : "pointer"}
        items="center" justify="space-between" minH={42} px="3" gap="2">
        <Text shrink={1}>{value}</Text>
        {options.length === 0 ? null : <Text aria-hidden>{expanded ? "▴" : "▾"}</Text>}
      </XStack>
      {expanded ? <YStack role="list" aria-label={name + " options"}>
        {options.map(({ key, label }) => <XStack key={key} role="button" tabIndex={0} aria-label={label} aria-pressed={key === selected} onPress={() => { setOpen(false); onChoose(key); }}
          cursor="pointer" items="center" gap="2" px="3" minH={42} borderTopWidth={1} borderColor="line-color">
          <DropdownSelectionMark selected={key === selected} />
          <Text shrink={1}>{label}</Text>
        </XStack>)}
      </YStack> : null}
    </YStack>
  </YStack>;
}
