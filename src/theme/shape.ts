import type { Shape } from "./palettes";

/**
 * The theme values that aren't colours. Tamagui resolves any theme value in any style, but its types allow only colours
 * by name, so each is named here once, typed to fit every style it is used in.
 */
const value = (key: keyof Shape) => key as never;

export const RADIUS_CONTROL = value("radius-control");
export const RADIUS_SMALL = value("radius-small");
/** Resolved by the look's own font (`tamagui.config.ts`), which `LookTheme` switches to. */
export const WEIGHT_TEXT = "text" as never;
export const WEIGHT_STRONG = "strong" as never;
export const FAMILY = "body" as never;
export const BORDER_WIDTH = value("border-width");
