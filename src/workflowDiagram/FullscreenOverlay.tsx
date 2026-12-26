import { Option } from "effect";
import { useEffect, useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { useStableOption } from "../stableOption";
import type { Content } from "../theme/content";
import { drawSome } from "../theme/drawSome";
import type { DiagramPanel } from "./interface";

/** The focused element, inside the diagram's shadow root too. */
const getFocused = (root: DocumentOrShadowRoot): Option.Option<Element> =>
  Option.map(Option.fromNullOr(root.activeElement), (focused) =>
    Option.getOrElse(Option.flatMap(Option.fromNullOr(focused.shadowRoot), getFocused), () => focused),
  );

const isHtml = (element: Element): element is HTMLElement => element instanceof HTMLElement;

/**
 * What the page draws over a fullscreen diagram in a browser. The renderer shows `overlay` inside its own modal dialog,
 * so this stays visible, focusable and read aloud while the rest of the page is inert.
 */
export function FullscreenOverlay({
  overlay,
  path,
  maybePanel,
}: {
  readonly overlay: HTMLElement;
  readonly path: Content;
  readonly maybePanel: Option.Option<DiagramPanel>;
}) {
  const open = Option.isSome(maybePanel);
  const maybeClose = useStableOption(Option.map(maybePanel, ({ close }) => close));
  useEffect(() => {
    if (Option.isNone(maybeClose)) return () => {};
    const closeOnEscape = (event: KeyboardEvent) => {
      // One Escape closes one thing. The diagram's key and tooltip come first, and so does its task list, which is on top.
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (event.composedPath().some((node) => node instanceof HTMLDialogElement && !node.classList.contains("fullscreen"))) return;
      event.preventDefault();
      maybeClose.value();
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [maybeClose]);
  // Move into the panel when it opens, and back to what opened it when it closes. React puts focus back where it was
  // while it removes the panel, so the return waits for the next layout instead of a cleanup.
  const opener = useRef(Option.none<HTMLElement>());
  useLayoutEffect(() => {
    if (open) {
      opener.current = Option.filter(getFocused(document), isHtml);
      overlay.tabIndex = -1;
      overlay.style.outline = "none";
      overlay.focus({ preventScroll: true });
      return;
    }
    const isOnPage = Option.match(Option.fromNullOr(document.activeElement), {
      onNone: () => true,
      onSome: (focused) => focused === document.body || overlay.contains(focused),
    });
    if (isOnPage && Option.isSome(opener.current) && opener.current.value.isConnected) opener.current.value.focus({ preventScroll: true });
    opener.current = Option.none();
  }, [open, overlay]);
  return createPortal(
    <>
      {path}
      {drawSome(maybePanel, ({ content }) => content)}
    </>,
    overlay,
  );
}
