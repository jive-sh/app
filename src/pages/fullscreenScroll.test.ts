import { expect, test } from "bun:test";
import { Option } from "effect";
import { beginScrollRestore, NO_SCROLL_RESTORE, saveScrollBeforeFullscreen, settleScrollRestore, visiblePartIn } from "./fullscreenScroll";
import type { VerticalBounds } from "./fullscreenScroll";

const box = (top: number, height: number): VerticalBounds => ({ top, bottom: top + height, height });

test("leaving fullscreen before resizePage runs measures the page at its saved scroll offset", () => {
  const scrollRestore = saveScrollBeforeFullscreen(NO_SCROLL_RESTORE, 0);
  // Header is back (page starts at 200), but the ScrollView is still scrolled to 117 dp.
  const maybePart = visiblePartIn({
    page: box(200, 667),
    diagram: box(200, 2096),
    maybeContent: Option.some(box(83, 2213)),
    isFillingDiagram: false,
    scrollRestore,
  });
  expect(maybePart).toEqual(Option.some({ top: -117, bottom: 550 }));
});

test("leaving fullscreen while scrollTo is still in flight still reports the restored offset", () => {
  const saved = saveScrollBeforeFullscreen(NO_SCROLL_RESTORE, 0);
  const { next, maybeTarget } = beginScrollRestore(saved, 117);
  expect(maybeTarget).toEqual(Option.some(0));
  expect(
    visiblePartIn({
      page: box(200, 667),
      diagram: box(200, 2096),
      maybeContent: Option.some(box(83, 2213)),
      isFillingDiagram: false,
      scrollRestore: next,
    }),
  ).toEqual(Option.some({ top: -117, bottom: 550 }));
});

test("restoring a nonzero pre-fullscreen scroll offset computes the visible slice from that offset", () => {
  const saved = saveScrollBeforeFullscreen(NO_SCROLL_RESTORE, 250);
  expect(
    visiblePartIn({
      page: box(200, 667),
      diagram: box(200, 2096),
      maybeContent: Option.some(box(83, 2213)),
      isFillingDiagram: false,
      scrollRestore: saved,
    }),
  ).toEqual(Option.some({ top: 133, bottom: 800 }));
});

test("entering fullscreen reports the full page height even while scrollTo is still in flight", () => {
  expect(
    visiblePartIn({
      page: box(24, 843),
      diagram: box(141, 843),
      maybeContent: Option.some(box(24, 2213)),
      isFillingDiagram: true,
      scrollRestore: saveScrollBeforeFullscreen(NO_SCROLL_RESTORE, 0),
    }),
  ).toEqual(Option.some({ top: 0, bottom: 843 }));
});

test("a stale scroll event at the fullscreen offset keeps restoring, and moving off it or landing clears it", () => {
  const { next } = beginScrollRestore(saveScrollBeforeFullscreen(NO_SCROLL_RESTORE, 0), 117);
  const stale = settleScrollRestore(next, { offset: 117, contentHeight: 2213, viewportHeight: 667 });
  expect(stale).toEqual(next);
  const landed = settleScrollRestore(stale, { offset: 0, contentHeight: 2213, viewportHeight: 667 });
  expect(landed).toEqual(NO_SCROLL_RESTORE);
  expect(
    visiblePartIn({
      page: box(200, 667),
      diagram: box(317, 2096),
      maybeContent: Option.some(box(200, 2213)),
      isFillingDiagram: false,
      scrollRestore: landed,
    }),
  ).toEqual(Option.some({ top: -117, bottom: 550 }));
});

test("re-entering fullscreen before restore finishes preserves the original scroll offset", () => {
  const { next } = beginScrollRestore(saveScrollBeforeFullscreen(NO_SCROLL_RESTORE, 250), 117);
  expect(saveScrollBeforeFullscreen(next, 117)).toEqual({ kind: "saved", y: 250 });
});

test("clamped targets and already-at-target restores clear without lingering", () => {
  const atTarget = beginScrollRestore(saveScrollBeforeFullscreen(NO_SCROLL_RESTORE, 0), 0);
  expect(atTarget).toEqual({ next: NO_SCROLL_RESTORE, maybeTarget: Option.some(0) });

  const { next } = beginScrollRestore(saveScrollBeforeFullscreen(NO_SCROLL_RESTORE, 2000), 117);
  const clamped = settleScrollRestore(next, { offset: 500, contentHeight: 1167, viewportHeight: 667 });
  expect(clamped).toEqual(NO_SCROLL_RESTORE);
});
