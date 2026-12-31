import { describe, expect, test } from "bun:test";
import { Option } from "effect";
import { holds, withoutRestart } from "../appUpdate/holds";
import { answerWhileOpen } from "./passkeyPrompt";

/** Android's passkey prompt over the app: the app is not at the front while it is open. */

const ANSWER_MS = 20;
const STILL_OPEN_MS = 3 * ANSWER_MS;

/** A prompt that is up, what the person does at it, and whether the app has heard anything back yet. */
function openPrompt() {
  const listeners = new Set<(state: string) => void>();
  const prompt = Promise.withResolvers<Option.Option<string>>();
  const heard = { times: 0 };
  const answer = answerWhileOpen({
    ask: () => prompt.promise,
    onAppState(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    answerMs: ANSWER_MS,
  }).finally(() => {
    heard.times++;
  });
  const become = (state: string) => {
    for (const listener of [...listeners]) listener(state);
  };
  return { answer, prompt, heard, listeners, become };
}

describe("a passkey prompt on Android", () => {
  test("is waited for while it is open, however long that takes", async () => {
    const { answer, prompt, heard, listeners, become } = openPrompt();
    become("background");
    await Bun.sleep(STILL_OPEN_MS);
    expect(heard.times).toBe(0);
    prompt.resolve(Option.some("used"));
    expect(await answer).toEqual(Option.some("used"));
    expect(listeners.size).toBe(0);
  });

  test("that is gone without an answer counts as closed", async () => {
    const { answer, listeners, become } = openPrompt();
    become("background");
    become("active");
    expect(await answer).toEqual(Option.none());
    expect(listeners.size).toBe(0);
  });

  test("whose answer comes just after the app is back at the front is answered", async () => {
    const { answer, prompt, become } = openPrompt();
    become("background");
    become("active");
    prompt.resolve(Option.some("used"));
    expect(await answer).toEqual(Option.some("used"));
  });

  test("that has not covered the app yet is not taken for closed, nor one that covers it again", async () => {
    const { answer, prompt, heard, become } = openPrompt();
    become("active");
    await Bun.sleep(STILL_OPEN_MS);
    expect(heard.times).toBe(0);
    for (const state of ["background", "active", "background"]) become(state);
    await Bun.sleep(STILL_OPEN_MS);
    expect(heard.times).toBe(0);
    prompt.resolve(Option.none());
    expect(await answer).toEqual(Option.none());
  });

  test("that fails fails with what the phone said", async () => {
    const { answer, prompt, listeners } = openPrompt();
    prompt.reject(new Error("NoCredentials"));
    await expect(answer).rejects.toThrow("NoCredentials");
    expect(listeners.size).toBe(0);
  });

  test("holds off a restart while it is open, and no longer once it is gone without an answer", async () => {
    const { answer, become } = openPrompt();
    const held = withoutRestart("passkey", () => answer);
    become("background");
    await Bun.sleep(STILL_OPEN_MS);
    expect(holds.getHolding()).toEqual(["passkey"]);
    become("active");
    await held;
    expect(holds.getHolding()).toEqual([]);
  });
});
