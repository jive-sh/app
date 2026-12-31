import { Option } from "effect";
import { useState } from "react";
import { DropdownSelectionMark } from "../theme/Dropdown";
import { Text } from "../theme/components";
import type { Content } from "../theme/content";
import { Dim } from "../theme/rows";
import { OUTLINE, RADIUS_CONTROL } from "../theme/shape";
import { XStack, YStack } from "../theme/tamagui";

interface ChoiceProps {
  readonly name: string;
  /** What is shown while the list is closed: the choice made, or what there is to choose. */
  readonly value: string;
  readonly options: ReadonlyArray<{ readonly key: string; readonly label: string }>;
  readonly maybeSelected: Option.Option<string>;
  readonly onChoose: (key: string) => void;
}

/** One choice out of a list that drops under it, with optional detail content beneath the label. */
export function ChoiceFieldWithDetail({ name, value, options, maybeSelected, onChoose, detail }: ChoiceProps & { readonly detail: Content }) {
  const [open, setOpen] = useState(false);
  const canChoose = options.length > 0;
  const expanded = open && canChoose;
  return (
    <YStack gap="1">
      <Dim>{name}</Dim>
      {detail}
      <YStack {...OUTLINE} borderColor={expanded ? "primary-background" : "border-color"} rounded={RADIUS_CONTROL}>
        <XStack
          role="button"
          aria-label={name}
          aria-disabled={!canChoose}
          aria-expanded={expanded}
          {...(canChoose ? { tabIndex: 0, onPress: () => setOpen(!open), cursor: "pointer" } : {})}
          items="center"
          justify="space-between"
          minH={42}
          px="3"
          gap="2"
        >
          <Text shrink={1}>{value}</Text>
          {canChoose && <Text aria-hidden>{expanded ? "▴" : "▾"}</Text>}
        </XStack>
        {expanded && (
          <YStack role="list" aria-label={name + " options"}>
            {options.map(({ key, label }) => {
              const selected = Option.contains(maybeSelected, key);
              return (
                <XStack
                  key={key}
                  role="button"
                  tabIndex={0}
                  aria-label={label}
                  aria-pressed={selected}
                  onPress={() => {
                    setOpen(false);
                    onChoose(key);
                  }}
                  cursor="pointer"
                  items="center"
                  gap="2"
                  px="3"
                  minH={42}
                  borderTopWidth={1}
                  borderColor="line-color"
                >
                  <DropdownSelectionMark selected={selected} />
                  <Text shrink={1}>{label}</Text>
                </XStack>
              );
            })}
          </YStack>
        )}
      </YStack>
    </YStack>
  );
}

/** One choice out of a list that drops under it. With nothing to choose from it can't be pressed. */
export function ChoiceField(props: ChoiceProps) {
  return <ChoiceFieldWithDetail {...props} detail={<></>} />;
}
