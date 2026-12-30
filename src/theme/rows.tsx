import { Option } from "effect";
import type { PressableProps } from "react-native";
import { Text } from "./components";
import { Checkbox, XStack, YStack, styled, type XStackProps } from "./tamagui";
import { OUTLINE, RADIUS_CONTROL, RADIUS_SMALL, WEIGHT_STRONG, WEIGHT_TEXT } from "./shape";
import type { Content } from "./content";

/** The pieces a page under the tabs is built from: full-width rows between lines, with plain text actions. */

/**
 * A page's column: the whole screen on a phone, a readable width in the middle of a wide window. A `wide` one, for a
 * page that draws a diagram, takes up to a large monitor's width, so two versions of a workflow fit side by side.
 */
export const PageColumn = styled(YStack, {
  self: "center",
  w: "100%",
  maxW: 640,
  shrink: 0,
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
    <XStack borderColor="border-color" {...OUTLINE} rounded={RADIUS_SMALL} px="1-5">
      <Text fontSize={12}>{children}</Text>
    </XStack>
  );
}

/** A setting inside a row: its name on the left, its control on the right. */
export function Setting({ name, children }: { readonly name: string; readonly children: Content }) {
  return (
    <XStack items="center" justify="space-between" flexWrap="wrap" gap="2" minH={40}>
      <Text fontSize={15}>{name}</Text>
      {children}
    </XStack>
  );
}

/** A row's actions, underlined words side by side. */
export const RowActions = styled(XStack, { flexWrap: "wrap", columnGap: "5" });

interface RowActionProps extends Pick<XStackProps, "aria-label"> {
  readonly onPress: () => void;
  readonly children: string;
}
/** Named by its own word. Give it an `aria-label` when the word alone would be ambiguous ("Rename agenticloud"). */
export function RowAction(props: RowActionProps) {
  return (
    <XStack
      role="button"
      tabIndex={0}
      aria-label={Option.getOrElse(Option.fromNullishOr(props["aria-label"]), () => props.children)}
      onPress={props.onPress}
      cursor="pointer"
      minH={40}
      items="center"
    >
      <Text fontSize={15} textDecorationLine="underline">
        {props.children}
      </Text>
    </XStack>
  );
}

/** One choice out of a few, side by side in one outline; the chosen one is filled, bold and marked ✓. */
export function Segmented<Choice extends string>(props: {
  readonly name: string;
  readonly options: ReadonlyArray<{ readonly option: Choice; readonly label: string }>;
  readonly chosen: Choice;
  readonly onChoose: (option: Choice) => void;
}) {
  return (
    <XStack role="radiogroup" aria-label={props.name} self="flex-start" borderColor="border-color" {...OUTLINE} rounded={RADIUS_CONTROL} overflow="hidden">
      {props.options.map(({ option, label }) => {
        const chosen = option === props.chosen;
        return (
          <XStack
            key={option}
            role="radio"
            tabIndex={0}
            aria-label={label}
            aria-checked={chosen}
            onPress={() => props.onChoose(option)}
            cursor="pointer"
            bg={chosen ? "primary-background" : "transparent"}
            px="3"
            minH={36}
            items="center"
          >
            <Text color={chosen ? "primary-color" : "color"} fontSize={14} fontWeight={chosen ? WEIGHT_STRONG : WEIGHT_TEXT}>
              {chosen ? `✓ ${label}` : label}
            </Text>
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
      <XStack
        w={42}
        h={24}
        rounded={12}
        borderWidth={2}
        borderColor={on ? "primary-background" : "border-color"}
        bg={on ? "primary-background" : "transparent"}
        px={3}
        items="center"
        justify={on ? "flex-end" : "flex-start"}
      >
        <XStack w={14} h={14} rounded={7} bg={on ? "primary-color" : "border-color"} />
      </XStack>
    </XStack>
  );
}

interface CheckboxRowProps extends Pick<PressableProps, "disabled"> {
  readonly name: string;
  readonly maybeDetail: Option.Option<string>;
  readonly maybeNote: Option.Option<string>;
  readonly maybeBadge: Option.Option<string>;
  readonly checked: boolean;
  readonly onPress: () => void;
}
const CHECKBOX_SIZE = 22;

/** A checkbox drawn as a full-width row, as tall as its text: its name and badge on the first line, the rest under them. */
export function CheckboxRow({ name, maybeDetail, maybeNote, maybeBadge, checked, onPress, ...state }: CheckboxRowProps) {
  const maybeDisabled = Option.fromNullishOr(state.disabled);
  const disabled = Option.contains(maybeDisabled, true);
  return (
    <Checkbox
      // Its default size sets a height, which holds the row at `minH` while its text runs over the next row.
      size={false}
      aria-label={name}
      {...Option.match(maybeDisabled, { onNone: () => ({}), onSome: (given) => ({ disabled: given, "aria-disabled": given }) })}
      checked={checked}
      onCheckedChange={onPress}
      cursor={disabled ? "default" : "pointer"}
      bg="transparent"
      w="100%"
      maxW="100%"
      rounded={0}
      borderWidth={0}
      borderBottomWidth={1}
      borderColor="line-color"
      px="4"
      py="3"
      minH={48}
      flexDirection="row"
      items="flex-start"
      justify="flex-start"
      gap="3"
    >
      <XStack
        w={CHECKBOX_SIZE}
        h={CHECKBOX_SIZE}
        shrink={0}
        rounded={RADIUS_SMALL}
        borderWidth={2}
        borderColor={checked ? "primary-background" : "border-color"}
        bg={checked ? "primary-background" : "transparent"}
        items="center"
        justify="center"
        opacity={disabled ? 0.55 : 1}
      >
        {checked && (
          <Text color="primary-color" fontSize={14} fontWeight={WEIGHT_STRONG}>
            ✓
          </Text>
        )}
      </XStack>
      <YStack flex={1} minW={0} gap="1">
        <XStack items="center" justify="space-between" gap="3" minH={CHECKBOX_SIZE}>
          <Text fontSize={16} flex={1} minW={0} text="left">
            {name}
          </Text>
          {Option.isSome(maybeBadge) && (
            <Dim fontSize={13} shrink={0}>
              {maybeBadge.value}
            </Dim>
          )}
        </XStack>
        {Option.isSome(maybeDetail) && (
          <Dim fontSize={13} text="left">
            {maybeDetail.value}
          </Dim>
        )}
        {Option.isSome(maybeNote) && (
          <Text fontSize={13} fontWeight={WEIGHT_STRONG} color="muted-color" text="left">
            {maybeNote.value}
          </Text>
        )}
      </YStack>
    </Checkbox>
  );
}

/** One fact of an organization: its name, and what it is beside it. */
export function Fact({ name, children }: { readonly name: string; readonly children: Content }) {
  return (
    <XStack role="group" aria-label={name} borderBottomWidth={1} borderColor="line-color" px="4" py="3" gap="3">
      <Text color="muted-color" fontSize={15} w={116} shrink={0}>
        {name}
      </Text>
      <YStack flex={1} minW={0}>
        {children}
      </YStack>
    </XStack>
  );
}

/** One field of a form, under its name. */
export function Field({ name, children }: { readonly name: string; readonly children: Content }) {
  return (
    <YStack gap="1-5" mt="3" mx="4">
      <Text color="muted-color" fontSize={14}>
        {name}
      </Text>
      {children}
    </YStack>
  );
}
