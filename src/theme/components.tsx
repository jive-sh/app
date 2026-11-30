import type { ReactNode } from "react";
import { Button, CoreText, Input, XStack, YStack, styled, type InputProps } from "./tamagui";

/**
 * The pages' building blocks, Tamagui components styled once in the theme's values (`palettes.ts`), so no page writes
 * a colour. Sizes are Tamagui's space tokens: "2" is 8 pixels, "3" 12, "6" 24.
 */

/** Text in the theme's colour. */
export const Text = styled(CoreText, { color: "color" });

/** A whole page's content, centred on a tall screen. It grows but never shrinks: a page longer than the screen scrolls. */
export const PageContent = styled(YStack, { grow: 1, shrink: 0, items: "center", justify: "center", gap: "2", p: "6" });

export const Title = styled(Text, { color: "color", fontSize: 32, fontWeight: "600" });

export const Subtitle = styled(Text, { color: "muted-color", fontSize: 16 });

/** One section of a page, under its heading. Its width is the page's own, so Android knows it before it wraps any text in it. */
export const Panel = styled(YStack, { items: "center", gap: "3", mt: "6", w: "100%", maxW: 360 });

export const Heading = styled(Text, { color: "color", fontSize: 24, fontWeight: "500" });

export const Note = styled(Text, { color: "muted-color", fontSize: 14, maxW: 360, text: "center" });

export const ErrorText = styled(Text, { color: "error-color", fontSize: 14, mt: "4", maxW: 360, text: "center" });

export const Value = styled(Text, { color: "color", fontSize: 14 });

export const PublicKeyText = styled(Text, { color: "color", fontFamily: "mono", fontSize: 13, maxW: 360 });

/** Bold beside the ✓, so trusted reads at a glance; the symbol and words carry it for anyone who can't see green. */
export const TrustedLabel = styled(Text, { color: "trusted-color", fontSize: 14, fontWeight: "600" });

/** Text on a box far from the page in lightness, unlike the plain trusted label in shape as well as colour. */
export const NotTrustedLabel = styled(Text, {
  self: "flex-start", bg: "not-trusted-background", rounded: 4, color: "not-trusted-color", fontSize: 14, fontWeight: "600", px: "1-5",
});

/** One machine or organization: an outlined card, its rows left-aligned. */
export const Card = styled(YStack, { self: "stretch", borderColor: "border-color", borderWidth: 1, rounded: 8, gap: "2", maxW: 360, p: "3" });

export const CardTitle = styled(Text, { color: "color", fontSize: 16, fontWeight: "600" });

/** A row of buttons, wrapping when the screen is narrow. */
export const Actions = styled(XStack, { flexWrap: "wrap", gap: "2" });

export const TextField = (props: InputProps) => (
  <Input
    borderColor="border-color"
    borderWidth={1}
    rounded={8}
    color={props.disabled === true ? "disabled-color" : "color"}
    bg="background"
    placeholderTextColor="placeholder-color"
    fontSize={16}
    px="3"
    py="2"
    {...props}
  />
);

export type ActionEmphasis = "primary" | "secondary";
export type ActionSize = "regular" | "small";

const SIZES: Readonly<Record<ActionSize, { readonly px: "5" | "3"; readonly py: "3" | "1-5"; readonly rounded: number; readonly fontSize: number }>> = {
  regular: { px: "5", py: "3", rounded: 8, fontSize: 16 },
  small: { px: "3", py: "1-5", rounded: 6, fontSize: 14 },
};

/**
 * A button: `primary` filled with the theme's text colour, `secondary` outlined, so the two differ in lightness and
 * in shape. `label` is the accessible name when the visible text alone would be ambiguous ("Trust E2E laptop").
 */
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
  readonly onPress: () => void;
  readonly children: ReactNode;
}) {
  const size = SIZES[props.size ?? "regular"];
  const primary = props.emphasis === "primary";
  return (
    <Button
      role={props.role ?? "button"}
      {...(props.label === undefined ? {} : { "aria-label": props.label })}
      {...(props.checked === undefined ? {} : { "aria-checked": props.checked })}
      {...(props.selected === undefined ? {} : { "aria-selected": props.selected })}
      {...(props.expanded === undefined ? {} : { "aria-expanded": props.expanded })}
      {...(props.grow === true ? { flex: 1 } : {})}
      onPress={props.onPress}
      bg={primary ? "primary-background" : "transparent"}
      borderColor={primary ? "primary-background" : "border-color"}
      borderWidth={1}
      rounded={size.rounded}
      px={size.px}
      py={size.py}
      minH={0}
      h="auto"
    >
      <Button.Text color={primary ? "primary-color" : "color"} fontSize={size.fontSize} fontWeight={primary ? "500" : "400"}>{props.children}</Button.Text>
    </Button>
  );
}
