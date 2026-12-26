import { Option } from "effect";
import { useContext, useEffect, useLayoutEffect, useRef, useState, type ComponentRef } from "react";
import { BackHandler, type View } from "react-native";
import { useElementRef } from "../elementRef";
import { PageViewportContext } from "../pages/Screen";
import { useSetFullscreen } from "./fullscreen";

/** In the app, a view that fills the page while its diagram is fullscreen. Back runs `onBack` and never leaves fullscreen. */
export function useFullscreenFrame({
  address,
  start,
  onBack,
}: {
  readonly address: string;
  /** Take over from the fullscreen diagram this one replaces. Read once. */
  readonly start: boolean;
  readonly onBack: () => void;
}) {
  const frame = useElementRef<ComponentRef<typeof View>>();
  const maybeViewport = useContext(PageViewportContext);
  const setFullscreen = useSetFullscreen();
  const maybeExpandedHeight = Option.map(
    Option.filter(maybeViewport, ({ maybeFullscreen }) => Option.exists(maybeFullscreen, (shown) => shown.frame === frame)),
    ({ height }) => height,
  );
  const expanded = Option.isSome(maybeExpandedHeight);
  const [first] = useState({ start, address });
  useLayoutEffect(() => {
    if (first.start) setFullscreen(Option.some({ frame, address: first.address }));
  }, [first, frame, setFullscreen]);
  const latestBack = useRef(onBack);
  latestBack.current = onBack;
  useEffect(() => {
    if (!expanded) return () => {};
    const back = BackHandler.addEventListener("hardwareBackPress", () => {
      latestBack.current();
      return true;
    });
    return () => back.remove();
  }, [expanded]);
  return { frame, maybeViewport, setFullscreen, maybeExpandedHeight };
}
