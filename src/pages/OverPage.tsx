import { Option } from "effect";
import { createContext, useContext, useLayoutEffect, useSyncExternalStore } from "react";
import { Keyboard } from "react-native";
import { useBackButton } from "../backButton";
import type { Content } from "../theme/content";
import { drawSome } from "../theme/drawSome";

/** What the app draws over a page. It isn't the page's own state, so a change to it never draws the page again. */
export interface PageOverlay {
  readonly getShown: () => Option.Option<Content>;
  /** Returns what stops listening. */
  readonly subscribe: (listener: () => void) => () => void;
  readonly show: (maybeContent: Option.Option<Content>) => void;
}

export function createPageOverlay(): PageOverlay {
  let maybeShown = Option.none<Content>();
  const listeners = new Set<() => void>();
  return {
    getShown: () => maybeShown,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    show(maybeContent) {
      maybeShown = maybeContent;
      for (const listener of listeners) listener();
    },
  };
}

/** Given by the page in the app. None in a browser, where a part of the page can be fixed to the window itself. */
export const PageOverlayContext = createContext(Option.none<PageOverlay>());

/** Whether the page is dimmed behind a list dropped from its header. Nothing is drawn over the page then, so the list stays clear. */
export const PageDimmedContext = createContext(false);

/** Where a page draws its overlay: after its header and its scroller, in the box that holds both and ends above the keyboard. */
export const PageOverlayOutlet = ({ overlay }: { readonly overlay: PageOverlay }) =>
  drawSome(useSyncExternalStore(overlay.subscribe, overlay.getShown), (content) => content);

/**
 * Draws a part of the page over it instead of in it. What is inside a scroller moves with it, so the app draws this in the
 * page's `PageOverlayOutlet`. Android's Back runs `onBack` while it is shown. A browser draws it where it is.
 */
export function OverPage({ onBack, children }: { readonly onBack: () => void; readonly children: Content }) {
  const maybeOverlay = useContext(PageOverlayContext);
  const dimmed = useContext(PageDimmedContext);
  const isOver = Option.isSome(maybeOverlay) && !dimmed;
  useLayoutEffect(() => {
    if (Option.isNone(maybeOverlay) || dimmed) return () => {};
    const overlay = maybeOverlay.value;
    overlay.show(Option.some(children));
    return () => overlay.show(Option.none());
  }, [maybeOverlay, dimmed, children]);
  // Android gives the focus of a field that is removed to the diagram and scrolls the page to it. Leave the field first.
  useLayoutEffect(() => (isOver ? () => Keyboard.dismiss() : () => {}), [isOver]);
  useBackButton({ enabled: isOver, onBack });
  return Option.isNone(maybeOverlay) ? <>{children}</> : <></>;
}
