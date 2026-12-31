import { afterEach, beforeEach, expect, test } from "bun:test";
import { holds } from "./appUpdate/holds";
import { ConvexNetworkError } from "./convex/errors";
import { ConvexError } from "./convex/functions";
import { createSignUp, type PasskeyAnswer } from "./signUp";

/** What a sign-up keeps between two presses, with a passkey prompt and a server played here. */

const CHALLENGE_MS = 40;
const lost = async () => {
  throw new ConvexNetworkError({ server: "jive", cause: new TypeError("Network request failed") });
};

const sent: Array<string> = [];
let passkeys = 0;
let reply: (answer: PasskeyAnswer) => Promise<void> = lost;
const createPlayed = (challengeMs: number) =>
  createSignUp({
    challengeMs,
    async makePasskey() {
      passkeys++;
      return { challenge: `c${passkeys}`, response: { id: `created${passkeys}` } };
    },
    async send(answer) {
      sent.push(answer.challenge);
      await reply(answer);
    },
  });
let signUp = createPlayed(60_000);

beforeEach(() => {
  sent.length = 0;
  passkeys = 0;
  reply = lost;
  signUp = createPlayed(60_000);
});
afterEach(() => {
  signUp.forget();
});

test("sends the same answer until the server accepts it, and then a new one", async () => {
  await expect(signUp.run()).rejects.toBeInstanceOf(ConvexNetworkError);
  await expect(signUp.run()).rejects.toBeInstanceOf(ConvexNetworkError);
  reply = async () => {};
  await signUp.run();
  await signUp.run();
  expect(sent).toEqual(["c1", "c1", "c1", "c2"]);
});

test("makes a new passkey after a refusal", async () => {
  reply = async () => {
    throw new ConvexError("This passkey prompt expired. Try again.");
  };
  await expect(signUp.run()).rejects.toBeInstanceOf(ConvexError);
  await expect(signUp.run()).rejects.toBeInstanceOf(ConvexError);
  expect(sent).toEqual(["c1", "c2"]);
});

test("makes a new passkey once the challenge is over", async () => {
  signUp = createPlayed(CHALLENGE_MS);
  await expect(signUp.run()).rejects.toBeInstanceOf(ConvexNetworkError);
  await Bun.sleep(CHALLENGE_MS * 2);
  expect(holds.getHolding()).toEqual([]);
  await expect(signUp.run()).rejects.toBeInstanceOf(ConvexNetworkError);
  expect(sent).toEqual(["c1", "c2"]);
});

test("keeps nothing that was dropped while it was being sent", async () => {
  const answer = Promise.withResolvers<void>();
  reply = () => answer.promise;
  const running = signUp.run();
  await Bun.sleep(1);
  signUp.forget();
  answer.reject(new TypeError("Network request failed"));
  await expect(running).rejects.toThrow("Network request failed");
  reply = async () => {};
  await signUp.run();
  expect(sent).toEqual(["c1", "c2"]);
});

test("a second tap while one is being sent makes no passkey and sends nothing", async () => {
  reply = async () => {
    await Bun.sleep(5);
  };
  await Promise.all([signUp.run(), signUp.run()]);
  expect(passkeys).toBe(1);
  expect(sent).toEqual(["c1"]);
});

test("holds off a restart into an update, which would lose the answer, for as long as it is kept", async () => {
  await expect(signUp.run()).rejects.toBeInstanceOf(ConvexNetworkError);
  expect(holds.getHolding()).toEqual(["signIn"]);
  signUp.forget();
  expect(holds.getHolding()).toEqual([]);
});
