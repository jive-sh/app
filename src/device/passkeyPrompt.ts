import { Option } from "effect";
import { createTimer } from "../timer";

/**
 * What the person answers at Android's passkey prompt: none when they close it, or when it is gone without an answer. The
 * prompt is an activity over this one, so the app is not at the front while it is open, however long the person takes,
 * and once the app has been covered and is at the front again, the prompt is gone. Android reports a prompt that was
 * closed with Back. It doesn't report one it removed itself, as it does when the app is opened from the home screen
 * while the prompt is up, and `react-native-passkeys` then never answers. An answer may still arrive for `answerMs`.
 */
export async function answerWhileOpen<A>({
  ask,
  onAppState,
  answerMs,
}: {
  readonly ask: () => Promise<Option.Option<A>>;
  /** Hears each state React Native gives the app, until what it returns is called. */
  readonly onAppState: (listener: (state: string) => void) => () => void;
  readonly answerMs: number;
}): Promise<Option.Option<A>> {
  const waiting = createTimer();
  let giveUp = () => {};
  const gone = new Promise<Option.Option<A>>((resolve) => {
    giveUp = () => resolve(Option.none());
  });
  let covered = false;
  const stopListening = onAppState((state) => {
    waiting.stop();
    if (state !== "active") covered = true;
    else if (covered) waiting.start(giveUp, answerMs);
  });
  try {
    return await Promise.race([ask(), gone]);
  } finally {
    waiting.stop();
    stopListening();
  }
}
