import { Option } from "effect";

/**
 * How far down a page starts, so nothing is drawn under the status bar. React Native answers 0, or nothing, when the app
 * asks before its window has insets, which happens on some cold starts; Android's own resources always know the height.
 */
export const topInset = ({ maybeFromWindow, fromResources }: { readonly maybeFromWindow: Option.Option<number>; readonly fromResources: number }): number =>
  Option.getOrElse(
    Option.filter(maybeFromWindow, (height) => height > 0),
    () => fromResources,
  );
