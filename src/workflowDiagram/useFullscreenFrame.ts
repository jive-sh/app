import { useContext, useEffect, useLayoutEffect, useRef, useState, type ComponentRef } from "react";
import { BackHandler, type View } from "react-native";
import { PageViewportContext } from "../pages/Screen";

/** In the app, a view that fills the page while its diagram is fullscreen. Back runs `onBack` and never leaves fullscreen. */
export function useFullscreenFrame({ address, start, onBack }: {
  readonly address: string;
  /** Take over from the fullscreen diagram this one replaces. Read once. */
  readonly start: boolean;
  readonly onBack: () => void;
}) {
  const frame = useRef<ComponentRef<typeof View>>(null);
  const viewport = useContext(PageViewportContext);
  const setFullscreen = viewport?.setFullscreen;
  const expanded = viewport?.fullscreen?.frame === frame;
  const [startsExpanded] = useState(start);
  useLayoutEffect(() => {
    if (startsExpanded) setFullscreen?.({ frame, address });
  }, []);
  const latestBack = useRef(onBack);
  latestBack.current = onBack;
  useEffect(() => {
    if (!expanded) return;
    const back = BackHandler.addEventListener("hardwareBackPress", () => {
      latestBack.current();
      return true;
    });
    return () => back.remove();
  }, [expanded]);
  return { frame, viewport, expandedHeight: expanded ? viewport?.height : undefined };
}
