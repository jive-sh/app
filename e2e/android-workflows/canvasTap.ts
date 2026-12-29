import { Option } from "effect";

export const DEFAULT_TAP_DURATION_MS = 50;
export const DEFAULT_POST_SWIPE_SETTLE_MS = 250;
export const DEFAULT_CLEAR_TAP_ATTEMPTS = 3;
export const DEFAULT_CLEAR_CHECK_POLLS = 6;
export const DEFAULT_CLEAR_CHECK_POLL_MS = 500;

/**
 * Builds an Android `input swipe` command at a single coordinate for a short duration so Android's `InputDispatcher`
 * and Chromium WebView receive a realistic non-zero press duration instead of a 0 ms `input tap` (`downTime == eventTime`).
 */
export function stationaryTapArgs({ x, y, durationMs }: { readonly x: string; readonly y: string; readonly durationMs: number }): ReadonlyArray<string> {
  return ["input", "swipe", x, y, x, y, String(durationMs)];
}

export interface CanvasTapFrame {
  readonly hasRuntime: boolean;
  readonly inputTraced: boolean;
  readonly dragging: boolean;
  readonly canvasFocused: boolean;
  readonly canvasClicks: number;
}

export type ClearCanvasPathResult<Frame extends CanvasTapFrame> =
  | {
      readonly cleared: true;
      readonly attempts: number;
      readonly deliveredClick: boolean;
      readonly lastFrame: Frame;
    }
  | {
      readonly cleared: false;
      readonly reason: "click-delivered-without-clearing" | "no-click-delivered";
      readonly attempts: number;
      readonly deliveredClick: boolean;
      readonly lastFrame: Frame;
    };

/**
 * Taps empty canvas after a swipe to clear the traced path.
 *
 * Waits a brief settle interval after the swipe releases `.dragging`, then taps and observes whether a trusted `click`
 * reached `.canvas`. Retries only when zero trusted click reached `.canvas` (dropped synthetic Android input event);
 * fails without retrying when a trusted click was delivered yet `inputTraced` stayed `true` (real diagram regression).
 */
export async function tapEmptyCanvasToClearPath<Frame extends CanvasTapFrame>(options: {
  readonly before: Frame;
  readonly isCleared: (frame: Frame) => boolean;
  readonly press: () => Promise<unknown>;
  readonly readFrame: () => Promise<Option.Option<Frame>>;
  readonly sleep: (milliseconds: number) => Promise<void>;
  readonly log: (line: string) => void;
  readonly postSwipeSettleMs: number;
  readonly maxAttempts: number;
  readonly pollsPerAttempt: number;
  readonly pollMs: number;
}): Promise<ClearCanvasPathResult<Frame>> {
  const { before, isCleared, press, readFrame, sleep, log, postSwipeSettleMs, maxAttempts, pollsPerAttempt, pollMs } = options;
  if (postSwipeSettleMs > 0) await sleep(postSwipeSettleMs);

  let latest = Option.getOrElse(await readFrame(), () => before);
  const baselineClicks = latest.canvasClicks;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const clicksBeforeTap = latest.canvasClicks;
    await press();

    let deliveredInAttempt = false;
    for (let poll = 0; poll < pollsPerAttempt; poll++) {
      const maybeFrame = await readFrame();
      if (Option.isSome(maybeFrame)) {
        latest = maybeFrame.value;
        if (isCleared(latest)) {
          return {
            cleared: true,
            attempts: attempt,
            deliveredClick: latest.canvasClicks > baselineClicks,
            lastFrame: latest,
          };
        }
        if (latest.canvasClicks > clicksBeforeTap) {
          deliveredInAttempt = true;
        }
      }
      if (poll + 1 < pollsPerAttempt && pollMs > 0) await sleep(pollMs);
    }

    if (deliveredInAttempt) {
      return {
        cleared: false,
        reason: "click-delivered-without-clearing",
        attempts: attempt,
        deliveredClick: true,
        lastFrame: latest,
      };
    }

    if (attempt < maxAttempts) {
      log(
        `Empty canvas tap attempt ${attempt}/${maxAttempts} delivered no click to .canvas ` +
          `(canvasClicks=${latest.canvasClicks}, canvasFocused=${String(latest.canvasFocused)}, dragging=${String(latest.dragging)}); retrying`,
      );
    }
  }

  return {
    cleared: false,
    reason: "no-click-delivered",
    attempts: maxAttempts,
    deliveredClick: latest.canvasClicks > baselineClicks,
    lastFrame: latest,
  };
}
