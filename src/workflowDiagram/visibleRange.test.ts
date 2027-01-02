import { expect, test } from "bun:test";
import { Option } from "effect";
import { createVisibleRange, type WebviewLayout } from "./visibleRange";

/** When the app is asked which part of the diagram shows, while the diagram goes to fullscreen and back. */

/** The heights the Android check read on a phone 412 wide. */
const onPage: WebviewLayout = { isFullscreen: false, maybeExpandedHeight: Option.none(), windowHeight: 2263, contentHeight: 2262 };
const filling: WebviewLayout = { isFullscreen: true, maybeExpandedHeight: Option.some(846.9), windowHeight: 847, contentHeight: 847 };

/** The webview in these layouts. The app answers each measure with the height of the window it measured. */
function play(first: WebviewLayout) {
  let layout = first;
  const measured: Array<number> = [];
  const visibleRange = createVisibleRange({
    isSettled: !first.isFullscreen || Option.isSome(first.maybeExpandedHeight),
    readLayout: () => layout,
    measure: async () => {
      const bottom = layout.windowHeight;
      measured.push(bottom);
      return Option.some({ top: 0, bottom });
    },
  });
  return {
    measured,
    ask: visibleRange.getVisibleRange,
    /** The diagram enters or leaves fullscreen and tells the app. */
    switchTo(isFullscreen: boolean) {
      layout = { ...layout, isFullscreen };
      visibleRange.onSwitch();
    },
    /** The app has followed, and says so. */
    async hear(maybeExpandedHeight: WebviewLayout["maybeExpandedHeight"], contentHeight: number) {
      layout = { ...layout, maybeExpandedHeight, contentHeight };
      visibleRange.onSent();
      await Bun.sleep(0);
    },
    async resize(windowHeight: number) {
      layout = { ...layout, windowHeight };
      visibleRange.onResize();
      await Bun.sleep(0);
    },
  };
}
const bottomOf = async (answer: ReturnType<ReturnType<typeof play>["ask"]>) => Option.toArray(await answer).map(({ bottom }) => bottom);

test("a question from the start of fullscreen is measured once, in the layout that stays", async () => {
  const { measured, ask, switchTo, hear, resize } = play(onPage);
  switchTo(true);
  const answer = ask();
  await hear(Option.some(846.9), 847);
  expect(measured).toEqual([]);
  await resize(847);
  expect(await bottomOf(answer)).toEqual([847]);
  expect(measured).toEqual([847]);
});

test("the window may take its new height before the app says so", async () => {
  const { measured, ask, switchTo, hear, resize } = play(onPage);
  switchTo(true);
  const answer = ask();
  await resize(847);
  expect(measured).toEqual([]);
  await hear(Option.some(846.9), 847);
  expect(await bottomOf(answer)).toEqual([847]);
});

test.each([
  { name: "a long workflow", contentHeight: 2262, windowHeight: 2263 },
  { name: "a workflow shorter than the webview's least height", contentHeight: 300, windowHeight: 458 },
])("a question from the end of fullscreen over $name is measured on the page", async ({ contentHeight, windowHeight }) => {
  const { measured, ask, switchTo, hear, resize } = play(filling);
  switchTo(false);
  const answer = ask();
  await hear(Option.none(), contentHeight);
  expect(measured).toEqual([]);
  await resize(windowHeight);
  expect(await bottomOf(answer)).toEqual([windowHeight]);
});

test("a window that already has its new height is measured without a resize", async () => {
  const { ask, switchTo, hear } = play({ ...onPage, windowHeight: 847 });
  switchTo(true);
  const answer = ask();
  await hear(Option.some(846.9), 847);
  expect(await bottomOf(answer)).toEqual([847]);
});

test.each([
  { name: "on the page", layout: onPage },
  { name: "in fullscreen", layout: filling },
  { name: "whatever the heights are", layout: { ...onPage, windowHeight: 900 } },
])("between switches a question is measured at once: $name", async ({ layout }) => {
  const { measured, ask } = play(layout);
  const answer = ask();
  expect(measured).toEqual([layout.windowHeight]);
  expect(await bottomOf(answer)).toEqual([layout.windowHeight]);
});

test("leaving again before the app has heard of fullscreen keeps no question waiting", async () => {
  const { ask, switchTo } = play(onPage);
  switchTo(true);
  const answer = ask();
  switchTo(false);
  expect(await bottomOf(answer)).toEqual([2263]);
});

test("a diagram that starts in fullscreen waits for the app's height", async () => {
  const { measured, ask, hear } = play({ ...filling, maybeExpandedHeight: Option.none() });
  const answer = ask();
  expect(measured).toEqual([]);
  await hear(Option.some(846.9), 847);
  expect(await bottomOf(answer)).toEqual([847]);
});

test("a measure that fullscreen overtakes is taken again there, and every question that waits is answered", async () => {
  const { measured, ask, switchTo, hear, resize } = play(onPage);
  const overtaken = ask();
  switchTo(true);
  const waiting = ask();
  await hear(Option.some(846.9), 847);
  await resize(847);
  expect([await bottomOf(overtaken), await bottomOf(waiting)]).toEqual([[847], [847]]);
  expect(measured).toEqual([2263, 847, 847]);
});

test("a width-only resize before fullscreen takes its height does not measure early", async () => {
  const { measured, ask, switchTo, hear, resize } = play(onPage);
  switchTo(true);
  const answer = ask();
  await hear(Option.some(846.9), 847);
  await resize(2263);
  expect(measured).toEqual([]);
  await resize(847);
  expect(await bottomOf(answer)).toEqual([847]);
  expect(measured).toEqual([847]);
});

test("intermediate width and minHeight resizes after leaving fullscreen do not measure before contents fit", async () => {
  const { measured, ask, switchTo, hear, resize } = play(filling);
  switchTo(false);
  const answer = ask();
  await hear(Option.none(), 2262);
  await resize(847);
  await resize(458);
  expect(measured).toEqual([]);
  await resize(2263);
  expect(await bottomOf(answer)).toEqual([2263]);
  expect(measured).toEqual([2263]);
});

test("leaving again before the app hears of fullscreen settles immediately even on a short workflow", async () => {
  const { ask, switchTo } = play({ isFullscreen: false, maybeExpandedHeight: Option.none(), windowHeight: 458, contentHeight: 300 });
  switchTo(true);
  const answer = ask();
  switchTo(false);
  expect(await bottomOf(answer)).toEqual([458]);
});
