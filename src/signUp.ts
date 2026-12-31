import { Option } from "effect";
import { holds } from "./appUpdate/holds";
import { unwrapConvexErrorData } from "./convex/errors";
import { createTimer } from "./timer";

/** What a sign-up sends: the challenge the server asked for a passkey with, and the new passkey's response to it. */
export interface PasskeyAnswer {
  readonly challenge: string;
  readonly response: unknown;
}

export interface SignUp {
  /** Sends the kept answer, or else a new passkey's. While one is being sent, another call waits for it and sends nothing. */
  run(): Promise<void>;
  /** Drops the kept answer, also while it is being sent. */
  forget(): void;
}

/**
 * Creating an account, where trying again sends the same answer: the server takes a challenge once, so the same answer sent
 * twice makes one account, and a second passkey would make a second account.
 *
 * An answer is kept from when it is sent until the server accepts or refuses it, and for no longer than `challengeMs`, how
 * long the server takes it. It is kept in this closure alone, never stored or logged, so no update restarts the app meanwhile.
 */
export function createSignUp({
  challengeMs,
  makePasskey,
  send,
}: {
  readonly challengeMs: number;
  readonly makePasskey: () => Promise<PasskeyAnswer>;
  readonly send: (answer: PasskeyAnswer) => Promise<void>;
}): SignUp {
  let maybeKept = Option.none<{ readonly answer: PasskeyAnswer; readonly hold: { release(): void } }>();
  let maybeRunning = Option.none<Promise<void>>();
  const expiry = createTimer();

  const forget = () => {
    expiry.stop();
    if (Option.isSome(maybeKept)) maybeKept.value.hold.release();
    maybeKept = Option.none();
  };

  const getAnswer = async (): Promise<PasskeyAnswer> => {
    if (Option.isSome(maybeKept)) return maybeKept.value.answer;
    // From before the server makes the challenge, so the answer is dropped no later than the server stops taking it.
    const askedAt = Date.now();
    const answer = await makePasskey();
    maybeKept = Option.some({ answer, hold: holds.take("signIn") });
    expiry.start(forget, askedAt + challengeMs - Date.now());
    return answer;
  };

  const attempt = async () => {
    try {
      await send(await getAnswer());
      forget();
    } catch (cause) {
      // Only a refusal says what became of the sign-up. After any other failure the account may exist.
      if (Option.isSome(unwrapConvexErrorData(cause))) forget();
      throw cause;
    }
  };

  return {
    run() {
      if (Option.isSome(maybeRunning)) return maybeRunning.value;
      const running = attempt().finally(() => {
        maybeRunning = Option.none();
      });
      maybeRunning = Option.some(running);
      return running;
    },
    forget,
  };
}
