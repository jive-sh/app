import { afterEach, expect, test } from "bun:test";
import { Option } from "effect";
import { fetchWithin, NoAnswerInTime } from "./fetchWithin";
import { ignore } from "./ignore";

/** A request against a server played at `fetch`, as Expo's fetch behaves on Android. */

const LIMIT_MS = 30;
const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

/** Answers the next request, and gives the signal that request was made with. */
function play(answer: (signal: AbortSignal) => Promise<Response>) {
  const made = Promise.withResolvers<AbortSignal>();
  const played = async (...request: Parameters<typeof fetch>) => {
    const signal = Option.getOrThrow(Option.flatMapNullishOr(Option.fromUndefinedOr(request[1]), (given) => given.signal));
    made.resolve(signal);
    return await answer(signal);
  };
  globalThis.fetch = Object.assign(played, { preconnect: () => {} });
  return made.promise;
}
const ask = () => fetchWithin({ limitMs: LIMIT_MS, request: ["https://jive.sh/", { method: "POST" }] });

test("a request that is never answered fails in time, and is cancelled", async () => {
  const made = play(() => new Promise(() => {}));
  await expect(ask()).rejects.toBeInstanceOf(NoAnswerInTime);
  expect((await made).aborted).toBe(true);
});

test("an answer whose body stops halfway fails too, and never passes for a whole one", async () => {
  const made = play(async (signal) => {
    const body = new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode("half"));
        signal.addEventListener("abort", () => controller.close());
      },
    });
    return new Response(body);
  });
  await expect(ask()).rejects.toBeInstanceOf(NoAnswerInTime);
  expect((await made).aborted).toBe(true);
});

test("a server that gave up on its own answer counts as one that didn't answer", async () => {
  play(async () => new Response("", { status: 408 })).catch(ignore);
  await expect(ask()).rejects.toBeInstanceOf(NoAnswerInTime);
});

test("an answer in time comes with its status and whole body, and is not cancelled later", async () => {
  const made = play(async () => new Response("whole", { status: 560 }));
  const answer = await ask();
  expect([answer.status, answer.ok, await answer.text()]).toEqual([560, false, "whole"]);
  await Bun.sleep(2 * LIMIT_MS);
  expect((await made).aborted).toBe(false);
});

test("a request that fails fails with what the phone said", async () => {
  play(async () => {
    throw new TypeError("Network request failed");
  }).catch(ignore);
  await expect(ask()).rejects.toThrow("Network request failed");
});
