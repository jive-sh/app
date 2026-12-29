import { describe, expect, test } from "bun:test";
import { Array as Arr, Option } from "effect";
import { DEFAULT_TAP_DURATION_MS, stationaryTapArgs, tapEmptyCanvasToClearPath, type CanvasTapFrame } from "./canvasTap";

const BASE_FRAME: CanvasTapFrame = {
  hasRuntime: true,
  inputTraced: true,
  dragging: false,
  canvasFocused: false,
  canvasClicks: 1,
};

describe("stationaryTapArgs", () => {
  test("builds a short stationary swipe with the configured tap duration", () => {
    expect(stationaryTapArgs({ x: "448", y: "1348", durationMs: DEFAULT_TAP_DURATION_MS })).toEqual(["input", "swipe", "448", "1348", "448", "1348", "50"]);
  });

  test("honors a custom duration", () => {
    expect(stationaryTapArgs({ x: "100", y: "200", durationMs: 80 })).toEqual(["input", "swipe", "100", "200", "100", "200", "80"]);
  });
});

describe("tapEmptyCanvasToClearPath", () => {
  test("settles after the swipe and succeeds on the first tap when the path clears", async () => {
    const sleeps: Array<number> = [];
    const logs: Array<string> = [];
    let taps = 0;
    let frame: CanvasTapFrame = BASE_FRAME;

    const result = await tapEmptyCanvasToClearPath({
      before: frame,
      isCleared: (current) => current.hasRuntime && !current.inputTraced,
      press: async () => {
        taps++;
        frame = { ...BASE_FRAME, inputTraced: false, canvasFocused: true, canvasClicks: frame.canvasClicks + 1 };
      },
      readFrame: async () => Option.some(frame),
      sleep: async (ms) => {
        sleeps.push(ms);
      },
      log: (line) => logs.push(line),
      postSwipeSettleMs: 250,
      maxAttempts: 3,
      pollsPerAttempt: 4,
      pollMs: 500,
    });

    expect(result.cleared).toBe(true);
    expect(result.attempts).toBe(1);
    expect(result.deliveredClick).toBe(true);
    expect(taps).toBe(1);
    expect(sleeps).toEqual([250]);
    expect(logs).toEqual([]);
  });

  test("retries when the first synthetic tap delivers zero clicks to .canvas and succeeds once a tap lands", async () => {
    const logs: Array<string> = [];
    let taps = 0;
    let frame: CanvasTapFrame = { ...BASE_FRAME, canvasClicks: 2 };

    const result = await tapEmptyCanvasToClearPath({
      before: frame,
      isCleared: (current) => current.hasRuntime && !current.inputTraced,
      press: async () => {
        taps++;
        // First tap is dropped by Android/WebView (no click, no focus change); second tap lands.
        if (taps === 2) {
          frame = { ...BASE_FRAME, inputTraced: false, canvasFocused: true, canvasClicks: 3 };
        }
      },
      readFrame: async () => Option.some(frame),
      sleep: async () => {},
      log: (line) => logs.push(line),
      postSwipeSettleMs: 250,
      maxAttempts: 3,
      pollsPerAttempt: 2,
      pollMs: 500,
    });

    expect(result.cleared).toBe(true);
    expect(result.attempts).toBe(2);
    expect(result.deliveredClick).toBe(true);
    expect(taps).toBe(2);
    expect(logs).toHaveLength(1);
    expect(Option.getOrElse(Arr.head(logs), () => "")).toContain("delivered no click to .canvas");
  });

  test("fails immediately without retrying when a trusted click reaches .canvas but fails to clear the path", async () => {
    const logs: Array<string> = [];
    let taps = 0;
    let frame: CanvasTapFrame = { ...BASE_FRAME, canvasClicks: 4 };

    const result = await tapEmptyCanvasToClearPath({
      before: frame,
      isCleared: (current) => current.hasRuntime && !current.inputTraced,
      press: async () => {
        taps++;
        // Click reached .canvas and moved focus, yet inputTraced stayed true (real diagram regression).
        frame = { ...BASE_FRAME, inputTraced: true, canvasFocused: true, canvasClicks: 5 };
      },
      readFrame: async () => Option.some(frame),
      sleep: async () => {},
      log: (line) => logs.push(line),
      postSwipeSettleMs: 0,
      maxAttempts: 3,
      pollsPerAttempt: 2,
      pollMs: 500,
    });

    expect(result.cleared).toBe(false);
    if (!result.cleared) {
      expect(result.reason).toBe("click-delivered-without-clearing");
    }
    expect(result.attempts).toBe(1);
    expect(result.deliveredClick).toBe(true);
    expect(taps).toBe(1);
    expect(logs).toEqual([]);
  });

  test("reports no-click-delivered after exhausting attempts when every synthetic tap is dropped", async () => {
    const logs: Array<string> = [];
    let taps = 0;
    const frame: CanvasTapFrame = { ...BASE_FRAME, canvasClicks: 1 };

    const result = await tapEmptyCanvasToClearPath({
      before: frame,
      isCleared: (current) => current.hasRuntime && !current.inputTraced,
      press: async () => {
        taps++;
      },
      readFrame: async () => Option.some(frame),
      sleep: async () => {},
      log: (line) => logs.push(line),
      postSwipeSettleMs: 0,
      maxAttempts: 3,
      pollsPerAttempt: 2,
      pollMs: 500,
    });

    expect(result.cleared).toBe(false);
    if (!result.cleared) {
      expect(result.reason).toBe("no-click-delivered");
    }
    expect(result.attempts).toBe(3);
    expect(result.deliveredClick).toBe(false);
    expect(taps).toBe(3);
    expect(logs).toHaveLength(2);
  });

  test("waits across transient blank/unavailable frames before concluding whether a tap landed", async () => {
    let taps = 0;
    let reads = 0;
    const cleared: CanvasTapFrame = { ...BASE_FRAME, inputTraced: false, canvasFocused: true, canvasClicks: 2 };

    const result = await tapEmptyCanvasToClearPath({
      before: { ...BASE_FRAME, canvasClicks: 1 },
      isCleared: (current) => current.hasRuntime && !current.inputTraced,
      press: async () => {
        taps++;
      },
      readFrame: async () => {
        reads++;
        // Read 1 is baseline before tap, read 2 is transient None during repaint, read 3 sees cleared state.
        if (reads === 1) return Option.some({ ...BASE_FRAME, canvasClicks: 1 });
        if (reads === 2) return Option.none();
        return Option.some(cleared);
      },
      sleep: async () => {},
      log: () => {},
      postSwipeSettleMs: 0,
      maxAttempts: 3,
      pollsPerAttempt: 3,
      pollMs: 100,
    });

    expect(result.cleared).toBe(true);
    expect(result.attempts).toBe(1);
    expect(taps).toBe(1);
  });
});
