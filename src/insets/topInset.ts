/**
 * How far down a page starts, so nothing is drawn under the status bar. React Native answers 0, or nothing, when the app
 * asks before its window has insets, which happens on some cold starts; Android's own resources always know the height.
 */
export const topInset = (heights: { readonly fromWindow: number | null | undefined; readonly fromResources: number }): number =>
  typeof heights.fromWindow === "number" && heights.fromWindow > 0 ? heights.fromWindow : heights.fromResources;
