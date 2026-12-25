import { useCallback, useContext, useEffect, type ComponentRef, type RefObject } from "react";
import { Platform, TextInput, type ScrollView, type View } from "react-native";
import { KeyboardTopContext } from "./context";
import { revealBy } from "./reveal";

/** The room left between the field being typed into and the keyboard. */
const FIELD_ROOM = 16;
/** Long enough for the page to be laid out again around a keyboard that just opened. */
const REVEAL_AFTER_MS = 120;

/** Scrolls `scroller`, drawn in `area`, until the field being typed into is above the keyboard. */
export function useRevealField({ scroller, area, offset, enabled }: {
  readonly scroller: RefObject<ComponentRef<typeof ScrollView> | null>;
  readonly area: RefObject<ComponentRef<typeof View> | null>;
  /** How far `scroller` is scrolled now. */
  readonly offset: RefObject<number>;
  readonly enabled: boolean;
}): () => void {
  const keyboardTop = useContext(KeyboardTopContext);
  const reveal = useCallback(() => {
    // Browsers bring the field into view themselves.
    if (!enabled || Platform.OS === "web") return;
    const field = TextInput.State.currentlyFocusedInput();
    if (field === null || field === undefined || area.current === null) return;
    area.current.measureInWindow((_x, top, _width, height) => field.measureInWindow((_fx, fieldTop, _fw, fieldHeight) => {
      const bottom = keyboardTop === undefined ? top + height : Math.min(top + height, keyboardTop);
      const by = revealBy({ field: { top: fieldTop, bottom: fieldTop + fieldHeight }, visible: { top, bottom }, room: FIELD_ROOM });
      if (by !== 0) scroller.current?.scrollTo({ y: Math.max(0, offset.current + by), animated: false });
    }));
  }, [area, enabled, keyboardTop, offset, scroller]);

  // Once the page is drawn shorter for a keyboard that just opened.
  useEffect(() => {
    if (keyboardTop === undefined) return;
    const timer = setTimeout(reveal, REVEAL_AFTER_MS);
    return () => clearTimeout(timer);
  }, [keyboardTop, reveal]);
  return reveal;
}
