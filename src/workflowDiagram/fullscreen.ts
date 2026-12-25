import { useContext, useEffect } from "react";
import { Platform } from "react-native";
import { PageViewportContext } from "../pages/Screen";

/** Where something drawn over a fullscreen diagram is placed from: the browser's window, or the diagram's own frame in the app. */
export const OVER_DIAGRAM = { position: Platform.OS === "web" ? "fixed" as const : "absolute" as const, zIndex: 20 };

/** The page's fullscreen diagram, if any. It outlasts the diagram, so the one that replaces it can start in fullscreen. */
export const useFullscreenDiagram = () => useContext(PageViewportContext)?.fullscreen;

/** Ends fullscreen when there is no diagram left to show, and the page's own controls are needed again. */
export function useEndFullscreen({ unavailable }: { readonly unavailable: boolean }): void {
  const setFullscreen = useContext(PageViewportContext)?.setFullscreen;
  useEffect(() => {
    if (unavailable) setFullscreen?.(undefined);
  }, [unavailable, setFullscreen]);
}

/** Ends fullscreen when the workflow's page closes. Its sub-workflows keep it. */
export function useEndFullscreenWithPage(): void {
  const setFullscreen = useContext(PageViewportContext)?.setFullscreen;
  useEffect(() => () => setFullscreen?.(undefined), [setFullscreen]);
}
