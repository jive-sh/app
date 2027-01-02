import { Option } from "effect";
import { useCallback, useContext, useEffect, type ComponentRef, type RefObject } from "react";
import { Platform, TextInput, type View } from "react-native";
import type { ElementRef } from "../elementRef";
import type { ScrollView } from "../theme/tamagui";
import { KeyboardTopContext } from "./context";
import { revealBy } from "./reveal";

/** The room left between the field being typed into and the keyboard. */
const FIELD_ROOM = 16;
/** Long enough for the page to be laid out again around a keyboard that just opened. */
const REVEAL_AFTER_MS = 120;

/** Scrolls `scroller`, drawn in `area`, until the field being typed into is above the keyboard. A field outside `area` moves nothing. */
export function useRevealField({
  scroller,
  area,
  offset,
}: {
  readonly scroller: ElementRef<ComponentRef<typeof ScrollView>>;
  readonly area: ElementRef<ComponentRef<typeof View>>;
  /** How far `scroller` is scrolled now. */
  readonly offset: RefObject<number>;
}): () => void {
  const maybeKeyboardTop = useContext(KeyboardTopContext);
  const reveal = useCallback(() => {
    // Browsers bring the field into view themselves.
    if (Platform.OS === "web") return;
    const maybeField = Option.fromNullishOr(TextInput.State.currentlyFocusedInput());
    const maybeArea = area.getElement();
    if (Option.isNone(maybeField) || Option.isNone(maybeArea) || !maybeArea.value.contains(maybeField.value)) return;
    maybeArea.value.measureInWindow((_x, top, _width, height) =>
      maybeField.value.measureInWindow((_fx, fieldTop, _fw, fieldHeight) => {
        const bottom = Option.match(maybeKeyboardTop, { onNone: () => top + height, onSome: (keyboardTop) => Math.min(top + height, keyboardTop) });
        const by = revealBy({ field: { top: fieldTop, bottom: fieldTop + fieldHeight }, visible: { top, bottom }, room: FIELD_ROOM });
        const maybeScroller = scroller.getElement();
        if (by !== 0 && Option.isSome(maybeScroller)) maybeScroller.value.scrollTo({ y: Math.max(0, offset.current + by), animated: false });
      }),
    );
  }, [area, maybeKeyboardTop, offset, scroller]);

  // Once the page is drawn shorter for a keyboard that just opened.
  useEffect(() => {
    if (Option.isNone(maybeKeyboardTop)) return () => {};
    const timer = setTimeout(reveal, REVEAL_AFTER_MS);
    return () => clearTimeout(timer);
  }, [maybeKeyboardTop, reveal]);
  return reveal;
}
