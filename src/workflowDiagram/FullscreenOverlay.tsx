import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { WorkflowDiagramProps } from "./interface";

/** The focused element, inside the diagram's shadow root too. */
function focusedElement(): HTMLElement | undefined {
  let focused = document.activeElement;
  while (focused?.shadowRoot?.activeElement) focused = focused.shadowRoot.activeElement;
  return focused instanceof HTMLElement ? focused : undefined;
}

/**
 * What the page draws over a fullscreen diagram in a browser. The renderer shows `overlay` inside its own modal dialog,
 * so this stays visible, focusable and read aloud while the rest of the page is inert.
 */
export function FullscreenOverlay({ overlay, path, panel }: {
  readonly overlay: HTMLElement;
  readonly path: ReactNode;
  readonly panel: WorkflowDiagramProps["panel"];
}) {
  const open = panel !== undefined;
  const close = panel?.close;
  useEffect(() => {
    if (close === undefined) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      // One Escape closes one thing. The diagram's key and tooltip come first, and so does its task list, which is on top.
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (event.composedPath().some((node) => node instanceof HTMLDialogElement && !node.classList.contains("fullscreen"))) return;
      event.preventDefault();
      close();
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [close]);
  // Move into the panel when it opens, and back to what opened it when it closes. React puts focus back where it was
  // while it removes the panel, so the return waits for the next layout instead of a cleanup.
  const opener = useRef<HTMLElement>(undefined);
  useLayoutEffect(() => {
    if (open) {
      opener.current = focusedElement();
      overlay.tabIndex = -1;
      overlay.style.outline = "none";
      overlay.focus({ preventScroll: true });
      return;
    }
    const focused = document.activeElement;
    if (opener.current?.isConnected && (focused === null || focused === document.body || overlay.contains(focused))) {
      opener.current.focus({ preventScroll: true });
    }
    opener.current = undefined;
  }, [open, overlay]);
  return createPortal(<>{path}{panel?.content}</>, overlay);
}
