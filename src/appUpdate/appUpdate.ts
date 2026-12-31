import { Option } from "effect";
import { createTimer } from "../timer";
import type { Holds } from "./holds";
import { createUpdater, getFinishedCheck, type UpdateSource, type UpdateStatus } from "./updater";

/**
 * The one updater of this run of the app's code. It starts with the first screen and never stops, and no component owns
 * it: Android can close the app's activity while the code keeps running (Back in an app that a link, a notification or
 * the installer opened, or a new language or text size). That removes every component, and the next activity draws them
 * all anew. The hold for being in the background is taken before the first is closed and released once the next is at
 * the front, so it has to outlive both. `Look` is what a restart is drawn in.
 */
export function createAppUpdate<Look>({
  source,
  isEnabled,
  holds,
  isAppActive,
  onAppState,
  onFinished,
  settleMs,
}: {
  readonly source: (getLook: () => Look) => UpdateSource;
  /** Whether this build takes updates at all. */
  readonly isEnabled: boolean;
  readonly holds: Holds;
  readonly isAppActive: () => boolean;
  /** Hears each state React Native gives the app, for as long as the code runs. */
  readonly onAppState: (listener: (state: string) => void) => void;
  /** Hears what each finished check ended in. */
  readonly onFinished: (outcome: string) => void;
  /** How long after the app comes to the front it checks. */
  readonly settleMs: number;
}) {
  let status: UpdateStatus = { kind: "notChecked" };
  let maybeLook = Option.none<Look>();
  const listeners = new Set<() => void>();

  const onStatus = (next: UpdateStatus) => {
    status = next;
    for (const listener of listeners) listener();
    const maybeFinished = getFinishedCheck(next);
    if (Option.isSome(maybeFinished)) onFinished(maybeFinished.value);
  };

  const start = () => {
    const updater = createUpdater({ source: source(() => Option.getOrThrow(maybeLook)), holds, onStatus });
    let maybeInBackground = Option.some(holds.take("background"));
    const settling = createTimer();
    const cameToFront = () =>
      settling.start(() => {
        if (Option.isSome(maybeInBackground)) maybeInBackground.value.release();
        maybeInBackground = Option.none();
        updater.run();
      }, settleMs);
    if (isAppActive()) cameToFront();
    onAppState((state) => {
      if (state === "active") return cameToFront();
      settling.stop();
      if (Option.isNone(maybeInBackground)) maybeInBackground = Option.some(holds.take("background"));
    });
  };

  return {
    getStatus: () => status,
    onChange(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    /** Takes what a restart is drawn in, and starts the updater the first time. */
    drawnIn(look: Look) {
      const isFirst = Option.isNone(maybeLook);
      maybeLook = Option.some(look);
      if (isFirst && isEnabled) start();
    },
  };
}
