import { Option } from "effect";

/** One timer at a time: starting it again puts off what it was going to do. */
export interface Timer {
  start(run: () => void, milliseconds: number): void;
  /** Does nothing when nothing was started, or it already ran. */
  stop(): void;
}

export function createTimer(): Timer {
  let maybeRunning = Option.none<ReturnType<typeof setTimeout>>();
  const stop = () => {
    if (Option.isSome(maybeRunning)) clearTimeout(maybeRunning.value);
    maybeRunning = Option.none();
  };
  return {
    start(run, milliseconds) {
      stop();
      maybeRunning = Option.some(setTimeout(run, milliseconds));
    },
    stop,
  };
}
