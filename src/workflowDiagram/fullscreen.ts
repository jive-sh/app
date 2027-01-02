import { Option } from "effect";
import { useContext, useEffect } from "react";
import { Platform } from "react-native";
import { PageViewportContext } from "../pages/Screen";

/** Where something drawn over a diagram is placed from: the browser's window, or in the app what it is drawn in, the diagram's frame or the page. */
export const OVER_DIAGRAM = { position: Platform.OS === "web" ? ("fixed" as const) : ("absolute" as const), zIndex: 20 };

/** The page's fullscreen diagram, if any. It outlasts the diagram, so the one that replaces it can start in fullscreen. */
export const useFullscreenDiagram = () => Option.flatMap(useContext(PageViewportContext), ({ maybeFullscreen }) => maybeFullscreen);

const outsideAPage = () => {};
/** Tells the page which diagram fills it. The same function each time, so an effect may depend on it. */
export const useSetFullscreen = () =>
  Option.match(useContext(PageViewportContext), { onNone: () => outsideAPage, onSome: ({ setFullscreen }) => setFullscreen });

/** Ends fullscreen when there is no diagram left to show, and the page's own controls are needed again. */
export function useEndFullscreen({ unavailable }: { readonly unavailable: boolean }): void {
  const setFullscreen = useSetFullscreen();
  useEffect(() => {
    if (unavailable) setFullscreen(Option.none());
  }, [unavailable, setFullscreen]);
}

/** Ends fullscreen when the workflow's page closes. Its sub-workflows keep it. */
export function useEndFullscreenWithPage(): void {
  const setFullscreen = useSetFullscreen();
  useEffect(() => () => setFullscreen(Option.none()), [setFullscreen]);
}
