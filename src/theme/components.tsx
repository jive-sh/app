import { Option } from "effect";
import type { PressableProps } from "react-native";
import { useReveal } from "../keyboard/context";
import { Button, CoreText, Input, XStack, YStack, styled, type ButtonProps, type InputProps } from "./tamagui";
import { BORDER_WIDTH, FAMILY, OUTLINE, RADIUS_CONTROL, RADIUS_SMALL, WEIGHT_STRONG, WEIGHT_TEXT } from "./shape";
import type { Content } from "./content";

/**
 * The pages' building blocks, Tamagui components styled once in the theme's values (`palettes.ts`), so no page writes
 * a colour. Sizes are Tamagui's space tokens: "2" is 8 pixels, "3" 12, "6" 24.
 */

/** A field already under an open keyboard is brought above it once it has the focus. */
const REVEAL_AFTER_MS = 50;

/** Text in the theme's colour. */
export const Text = styled(CoreText, { color: "color", fontFamily: FAMILY, fontWeight: WEIGHT_TEXT });

/** A whole page's content, centred on a tall screen. It grows but never shrinks: a page longer than the screen scrolls. */
export const PageContent = styled(YStack, { grow: 1, shrink: 0, items: "center", justify: "center", gap: "2", p: "6" });

export const Subtitle = styled(Text, { color: "muted-color", fontSize: 16, text: "center" });

/** One section of a page, under its heading. Its width is the page's own, so Android knows it before it wraps any text in it. */
export const Panel = styled(YStack, { self: "center", items: "center", gap: "3", mt: "6", w: "100%", maxW: 360 });

export const Heading = styled(Text, { color: "color", fontSize: 24, fontWeight: WEIGHT_STRONG });

export const Note = styled(Text, { color: "muted-color", fontSize: 14, maxW: 360, text: "center" });

export const ErrorText = styled(Text, { color: "error-color", fontSize: 14, mt: "4", maxW: 360, text: "center" });

export const Value = styled(Text, { color: "color", fontSize: 14 });

export const PublicKeyText = styled(Text, { color: "color", fontFamily: "mono", fontSize: 13, maxW: 360 });

/** Bold beside the ✓, so trusted reads at a glance; the symbol and words carry it for anyone who can't see green. */
export const TrustedLabel = styled(Text, { color: "trusted-color", fontSize: 14, fontWeight: WEIGHT_STRONG });

/** Text on a box far from the page in lightness, unlike the plain trusted label in shape as well as colour. */
export const NotTrustedLabel = styled(Text, {
  self: "flex-start", bg: "not-trusted-background", rounded: RADIUS_SMALL, color: "not-trusted-color", fontSize: 14, fontWeight: WEIGHT_STRONG, px: "1-5",
});

/** One machine or organization: an outlined card, its rows left-aligned. */
export const Card = styled(YStack, { self: "stretch", borderColor: "border-color", borderWidth: 1, rounded: 8, gap: "2", maxW: 360, p: "3" });

export const CardTitle = styled(Text, { color: "color", fontSize: 16, fontWeight: "600" });

/** A row of buttons, wrapping when the screen is narrow. */
export const Actions = styled(XStack, { flexWrap: "wrap", gap: "2" });

const isOn = Option.contains(true);

export const TextField = (props: InputProps) => {
  const reveal = useReveal();
  return (
  <Input
    onFocus={() => { setTimeout(reveal, REVEAL_AFTER_MS); }}
    borderColor="border-color"
    {...OUTLINE}
    rounded={RADIUS_CONTROL}
    fontFamily={FAMILY}
    fontWeight={WEIGHT_TEXT}
    color={isOn(Option.fromNullishOr(props.disabled)) ? "disabled-color" : "color"}
    bg="background"
    placeholderTextColor="placeholder-color"
    fontSize={16}
    px="3"
    py="2"
    {...props}
  />
  );
};

export type ActionEmphasis = "primary" | "secondary";
export type ActionSize = "regular" | "small";

const SIZES: Readonly<Record<ActionSize, { readonly px: "5" | "3"; readonly py: "3" | "1-5"; readonly fontSize: number }>> = {
  regular: { px: "5", py: "3", fontSize: 16 },
  small: { px: "3", py: "1-5", fontSize: 14 },
};

/** `aria-label` names a button when its text alone would be ambiguous ("Trust E2E laptop"). */
interface PageButtonProps extends Pick<ButtonProps, "aria-label" | "aria-checked" | "aria-expanded" | "role">, Pick<PressableProps, "disabled"> {
  readonly emphasis: ActionEmphasis;
  readonly onPress: () => void;
  readonly children: Content;
}

function SizedButton({ size, props }: { readonly size: ActionSize; readonly props: PageButtonProps }) {
  const { emphasis, onPress, children, disabled: _, ...state } = props;
  const { px, py, fontSize } = SIZES[size];
  const primary = emphasis === "primary";
  const maybeDisabled = Option.fromNullishOr(props.disabled);
  return (
    <Button
      size={false}
      role="button"
      {...state}
      {...Option.match(maybeDisabled, { onNone: () => ({}), onSome: (disabled) => ({ disabled, "aria-disabled": disabled }) })}
      {...(isOn(maybeDisabled) ? { opacity: 0.55 } : { onPress })}
      bg={primary ? "primary-background" : "transparent"}
      borderColor={primary ? "primary-background" : "border-color"}
      {...OUTLINE}
      rounded={RADIUS_CONTROL}
      flexDirection="column"
      items="stretch"
      maxW="100%"
      px={px}
      py={py}
    >
      <Text color={primary ? "primary-color" : "color"} fontSize={fontSize} fontWeight={primary ? WEIGHT_STRONG : WEIGHT_TEXT} text="center">{children}</Text>
    </Button>
  );
}

/**
 * A button: `primary` filled with the theme's text colour, `secondary` outlined, so the two differ in lightness and
 * in shape.
 */
export const PageButton = (props: PageButtonProps) => <SizedButton size="regular" props={props} />;
/** A button inside a row or a panel. */
export const SmallButton = (props: PageButtonProps) => <SizedButton size="small" props={props} />;

/** `PageButton` and `SmallButton` for the pages that don't use them yet. */
export function ActionButton(props: {
  readonly emphasis: ActionEmphasis;
  readonly size?: ActionSize;
  readonly label?: string;
  readonly role?: "button" | "link" | "radio" | "tab";
  /** A radio's state. */
  readonly checked?: boolean;
  /** A tab's state. */
  readonly selected?: boolean;
  /** A dropdown's trigger: whether its list is open. */
  readonly expanded?: boolean;
  /** Takes an equal share of its row's width, as each top tab does. */
  readonly grow?: boolean;
  readonly disabled?: boolean;
  readonly onPress: () => void;
  readonly children: Content;
}) {
  const size = SIZES[props.size ?? "regular"];
  const primary = props.emphasis === "primary";
  return (
    <Button
      size={false}
      role={props.role ?? "button"}
      {...(props.label === undefined ? {} : { "aria-label": props.label })}
      {...(props.checked === undefined ? {} : { "aria-checked": props.checked })}
      {...(props.selected === undefined ? {} : { "aria-selected": props.selected })}
      {...(props.expanded === undefined ? {} : { "aria-expanded": props.expanded })}
      {...(props.grow === true ? { flex: 1 } : {})}
      onPress={props.disabled ? undefined : props.onPress}
      disabled={props.disabled}
      aria-disabled={props.disabled}
      opacity={props.disabled ? 0.55 : undefined}
      bg={primary ? "primary-background" : "transparent"}
      borderColor={primary ? "primary-background" : "border-color"}
      borderWidth={BORDER_WIDTH}
      rounded={RADIUS_CONTROL}
      flexDirection="column"
      items="stretch"
      maxW="100%"
      px={size.px}
      py={size.py}
    >
      <Text color={primary ? "primary-color" : "color"} fontSize={size.fontSize} fontWeight={primary ? WEIGHT_STRONG : WEIGHT_TEXT} text="center">{props.children}</Text>
    </Button>
  );
}
