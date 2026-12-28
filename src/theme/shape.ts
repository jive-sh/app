/**
 * The theme values that aren't colours, by the name each has in `palettes.ts`. Tamagui resolves a theme value in any style.
 * Its types know the radii and the font's own values by name (`tamagui.config.ts`), and no name at all for a border's width.
 */
export const RADIUS_CONTROL = "radius-control";
export const RADIUS_SMALL = "radius-small";
/** Resolved by the look's own font (`tamagui.config.ts`), which `LookTheme` switches to. */
export const WEIGHT_TEXT = "text";
export const WEIGHT_STRONG = "strong";
export const FAMILY = "body";
export const MONO_FAMILY = "mono";
/** The outline of a control or a tag, as wide as the look draws it. */
export const OUTLINE: Readonly<Record<string, string>> = { borderWidth: "border-width" };
