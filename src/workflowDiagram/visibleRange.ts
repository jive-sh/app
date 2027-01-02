import { Option } from "effect";
import type { VisiblePart } from "./webviewProps";

/** What the webview knows of the place the app gives it. Heights are in its own pixels, which are as large as the app's. */
export interface WebviewLayout {
  /** What the diagram last told the app. */
  readonly isFullscreen: boolean;
  /** What the app last said of the page that the diagram fills, none while it doesn't. */
  readonly maybeExpandedHeight: Option.Option<number>;
  readonly windowHeight: number;
  readonly contentHeight: number;
}

/**
 * Asks the app which part of the diagram shows, and answers only with a measure of the layout that stays. The diagram is in
 * or out of fullscreen at once, but the app hears of it later and then lays the webview out again. A question waits only
 * between those two: at any other time it is asked at once, whatever the heights are.
 */
export function createVisibleRange({
  isSettled: startsSettled,
  readLayout,
  measure,
}: {
  readonly isSettled: boolean;
  readonly readLayout: () => WebviewLayout;
  readonly measure: () => Promise<typeof VisiblePart.Type>;
}) {
  let isSettled = startsSettled;
  let maybeSettledFullscreen = startsSettled ? Option.some(readLayout().isFullscreen) : Option.none<boolean>();
  let hasResized = false;
  /** How often fullscreen was entered or left. */
  let switches = 0;
  const waiting: Array<() => void> = [];
  const settle = () => {
    if (isSettled) return;
    const { isFullscreen, maybeExpandedHeight, windowHeight, contentHeight } = readLayout();
    if (isFullscreen !== Option.isSome(maybeExpandedHeight)) return;
    if (!Option.contains(maybeSettledFullscreen, isFullscreen)) {
      // A width change alone can fire resize before the window takes its new height.
      // Fullscreen matches expandedHeight; on the page, matchContents grows the window to at least contentHeight.
      const isHeightReady = Option.match(maybeExpandedHeight, {
        onSome: (expanded) => Math.abs(windowHeight - expanded) <= 1,
        onNone: () => windowHeight >= contentHeight - 1 && (hasResized || Math.abs(windowHeight - contentHeight) <= 1),
      });
      if (!isHeightReady) return;
    }
    isSettled = true;
    maybeSettledFullscreen = Option.some(isFullscreen);
    for (const goOn of waiting.splice(0)) goOn();
  };
  const getVisibleRange = async (): Promise<typeof VisiblePart.Type> => {
    if (!isSettled)
      await new Promise<void>((resolve) => {
        waiting.push(resolve);
      });
    const before = switches;
    const maybePart = await measure();
    // The reader can enter or leave fullscreen before the app's answer arrives.
    return before === switches ? maybePart : await getVisibleRange();
  };
  return {
    getVisibleRange,
    /** To be called as the diagram enters or leaves fullscreen, before the app hears of it. */
    onSwitch: () => {
      switches++;
      isSettled = false;
      hasResized = false;
      // Someone who leaves again before the app has heard of fullscreen is back in the layout that is still there.
      settle();
    },
    /** To be called for each new size of the window. */
    onResize: () => {
      hasResized = true;
      settle();
    },
    /** To be called each time the app sends something. */
    onSent: settle,
  };
}
