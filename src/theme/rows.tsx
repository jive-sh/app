import type { ReactNode } from "react";
import { Text } from "./components";
import { Checkbox, XStack, YStack, styled } from "./tamagui";
import { BORDER_WIDTH, RADIUS_CONTROL, RADIUS_SMALL, WEIGHT_STRONG, WEIGHT_TEXT } from "./shape";

/** The pieces a page under the tabs is built from: full-width rows between lines, with plain text actions. */

/**
 * A page's column: the whole screen on a phone, a readable width in the middle of a wide window. A `wide` one, for a
 * page that draws a diagram, takes up to a large monitor's width, so two versions of a workflow fit side by side.
 */
export const PageColumn = styled(YStack, {
  self: "center", w: "100%", maxW: 640, shrink: 0,
  variants: { dimmed: { true: { opacity: 0.25, pointerEvents: "none" } }, wide: { true: { maxW: 1600 } } } as const,
});

export const Row = styled(YStack, { borderBottomWidth: 1, borderColor: "line-color", px: "4", py: "3", gap: "2" });

/** One of many rows that are read together: a connector's repositories, a month's figures. */
export const DenseRow = styled(YStack, { borderBottomWidth: 1, borderColor: "line-color", px: "4", py: "1-5" });

/** A row's first line: its name and marks, wrapping when the screen is narrow. */
export const RowTop = styled(XStack, { items: "center", flexWrap: "wrap", gap: "2" });

export const RowName = styled(Text, { fontSize: 17, fontWeight: WEIGHT_STRONG });

export const Dim = styled(Text, { color: "muted-color", fontSize: 14 });

/** A name above a row or a field. */
export const RowLabel = styled(Text, { color: "muted-color", fontSize: 14, px: "4", pt: "3" });

export function Tag({ children }: { readonly children: string }) {
  return (
    <XStack borderColor="border-color" borderWidth={BORDER_WIDTH} rounded={RADIUS_SMALL} px="1-5">
      <Text fontSize={12}>{children}</Text>
    </XStack>
  );
}

/** A setting inside a row: its name on the left, its control on the right. */
export function Setting({ name, children }: { readonly name: string; readonly children: ReactNode }) {
  return (
    <XStack items="center" justify="space-between" flexWrap="wrap" gap="2" minH={40}>
      <Text fontSize={15}>{name}</Text>
      {children}
    </XStack>
  );
}

/** A row's actions, underlined words side by side. */
export const RowActions = styled(XStack, { flexWrap: "wrap", columnGap: "5" });

/** `label` is the accessible name when the word alone would be ambiguous ("Rename agenticloud"). */
export function RowAction({ label, onPress, children }: { readonly label?: string; readonly onPress: () => void; readonly children: string }) {
  return (
    <XStack role="button" tabIndex={0} aria-label={label === undefined ? children : label} onPress={onPress} cursor="pointer" minH={40} items="center">
      <Text fontSize={15} textDecorationLine="underline">{children}</Text>
    </XStack>
  );
}

/** One choice out of a few, side by side in one outline; the chosen one is filled, bold and marked ✓. */
export function Segmented<Option extends string>(props: {
  readonly name: string;
  readonly options: ReadonlyArray<{ readonly option: Option; readonly label: string }>;
  readonly chosen: Option;
  readonly onChoose: (option: Option) => void;
}) {
  return (
    <XStack role="radiogroup" aria-label={props.name} self="flex-start" borderColor="border-color" borderWidth={BORDER_WIDTH} rounded={RADIUS_CONTROL} overflow="hidden">
      {props.options.map(({ option, label }) => {
        const chosen = option === props.chosen;
        return (
          <XStack key={option} role="radio" tabIndex={0} aria-label={label} aria-checked={chosen} onPress={() => props.onChoose(option)} cursor="pointer" bg={chosen ? "primary-background" : "transparent"} px="3" minH={36} items="center">
            <Text color={chosen ? "primary-color" : "color"} fontSize={14} fontWeight={chosen ? WEIGHT_STRONG : WEIGHT_TEXT}>{chosen ? `✓ ${label}` : label}</Text>
          </XStack>
        );
      })}
    </XStack>
  );
}

/** On or Off: the word, and a track whose knob sits right and is filled when on, left and hollow when off. */
export function Switch({ name, on, onPress }: { readonly name: string; readonly on: boolean; readonly onPress: () => void }) {
  return (
    <XStack role="switch" tabIndex={0} aria-label={name} aria-checked={on} onPress={onPress} cursor="pointer" items="center" gap="2" minH={40}>
      <Text fontSize={14}>{on ? "On" : "Off"}</Text>
      <XStack w={42} h={24} rounded={12} borderWidth={2} borderColor={on ? "primary-background" : "border-color"} bg={on ? "primary-background" : "transparent"} px={3} items="center" justify={on ? "flex-end" : "flex-start"}>
        <XStack w={14} h={14} rounded={7} bg={on ? "primary-color" : "border-color"} />
      </XStack>
    </XStack>
  );
}

/** A checkbox drawn as a full-width row. */
export function CheckboxRow({ name, checked, disabled, onPress }: {
  readonly name: string;
  readonly checked: boolean;
  readonly disabled?: boolean;
  readonly onPress: () => void;
}) {
  return (
    <Checkbox aria-label={name} aria-disabled={disabled} checked={checked} disabled={disabled}
      onCheckedChange={onPress} cursor={disabled ? "default" : "pointer"} bg="transparent"
      w="100%" maxW="100%" rounded={0} borderWidth={0} borderBottomWidth={1} borderColor="line-color"
      px="4" minH={48} flexDirection="row" items="center" justify="flex-start" gap="3">
      <XStack w={22} h={22} rounded={RADIUS_SMALL} borderWidth={2} borderColor={checked ? "primary-background" : "border-color"}
        bg={checked ? "primary-background" : "transparent"} items="center" justify="center" opacity={disabled ? 0.55 : 1}>
        {checked ? <Text color="primary-color" fontSize={14} fontWeight={WEIGHT_STRONG}>✓</Text> : null}
      </XStack>
      <Text fontSize={16} flex={1} text="left">{name}</Text>
    </Checkbox>
  );
}

/** One fact of an organization: its name, and what it is beside it. A dense one is a line of a list, its figure at the right edge. */
export function Fact({ name, dense, children }: { readonly name: string; readonly dense?: boolean; readonly children: ReactNode }) {
  return (
    <XStack role="group" aria-label={name} borderBottomWidth={1} borderColor="line-color" px="4" py={dense === true ? "1-5" : "3"} gap="3">
      <Text color={dense === true ? "color" : "muted-color"} fontSize={15} {...(dense === true ? { flex: 1 } : { w: 108 })}>{name}</Text>
      <YStack {...(dense === true ? {} : { flex: 1 })}>{children}</YStack>
    </XStack>
  );
}

/** One field of a form, under its name. */
export function Field({ name, children }: { readonly name: string; readonly children: ReactNode }) {
  return (
    <YStack gap="1-5" mt="3" mx="4">
      <Text color="muted-color" fontSize={14}>{name}</Text>
      {children}
    </YStack>
  );
}
