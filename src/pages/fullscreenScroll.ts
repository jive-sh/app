import { Option } from "effect";

/** A vertical slice of a box, in pixels from the top of the screen. */
export interface VerticalBounds {
  readonly top: number;
  readonly bottom: number;
  readonly height: number;
}

/**
 * The page scroll offset to restore after a diagram leaves fullscreen.
 * - `saved`: waiting for the page to lay out with its header back before scrolling.
 * - `restoring`: `scrollTo(y)` was called from `from`, waiting for the scroll view to move.
 */
export type ScrollRestore =
  | { readonly kind: "none" }
  | { readonly kind: "saved"; readonly y: number }
  | { readonly kind: "restoring"; readonly y: number; readonly from: number };

export const NO_SCROLL_RESTORE: ScrollRestore = { kind: "none" };

/** Keeps the pre-fullscreen scroll offset while entering fullscreen, preserving it across a fast re-entry. */
export function saveScrollBeforeFullscreen(current: ScrollRestore, offset: number): ScrollRestore {
  return current.kind === "none" ? { kind: "saved", y: offset } : { kind: "saved", y: current.y };
}

/** Marks the saved offset as sent to the scroll view, returning the offset to scroll to when one was waiting. */
export function beginScrollRestore(current: ScrollRestore, from: number): { readonly next: ScrollRestore; readonly maybeTarget: Option.Option<number> } {
  if (current.kind !== "saved") return { next: current, maybeTarget: Option.none() };
  const next: ScrollRestore = Math.abs(current.y - from) <= 1 ? NO_SCROLL_RESTORE : { kind: "restoring", y: current.y, from };
  return { next, maybeTarget: Option.some(current.y) };
}

/** Clears a pending restore once the scroll view moves off its fullscreen offset or lands at the clamped target. */
export function settleScrollRestore(
  current: ScrollRestore,
  scroll: { readonly offset: number; readonly contentHeight: number; readonly viewportHeight: number },
): ScrollRestore {
  if (current.kind !== "restoring") return current;
  const maxScroll = Math.max(0, scroll.contentHeight - scroll.viewportHeight);
  const expected = Math.min(current.y, maxScroll);
  return Math.abs(scroll.offset - current.from) > 1 || Math.abs(scroll.offset - expected) <= 1 ? NO_SCROLL_RESTORE : current;
}

/**
 * The part of `diagram` that shows in `page`, from `diagram`'s own top. While fullscreen fills `page` or is still
 * scrolling back to its pre-fullscreen offset, uses the layout that stays rather than the scroll view's in-flight position.
 */
export function visiblePartIn({
  page,
  diagram,
  maybeContent,
  isFillingDiagram,
  scrollRestore,
}: {
  readonly page: VerticalBounds;
  readonly diagram: VerticalBounds;
  readonly maybeContent: Option.Option<VerticalBounds>;
  readonly isFillingDiagram: boolean;
  readonly scrollRestore: ScrollRestore;
}): Option.Option<{ readonly top: number; readonly bottom: number }> {
  if (page.height === 0 || diagram.height === 0) return Option.none();
  if (isFillingDiagram) return Option.some({ top: 0, bottom: page.height });
  if (scrollRestore.kind !== "none" && Option.isSome(maybeContent)) {
    const maxScroll = Math.max(0, maybeContent.value.height - page.height);
    const targetY = Math.min(scrollRestore.y, maxScroll);
    const top = targetY - (diagram.top - maybeContent.value.top);
    return Option.some({ top, bottom: top + page.height });
  }
  return Option.some({ top: page.top - diagram.top, bottom: page.bottom - diagram.top });
}
