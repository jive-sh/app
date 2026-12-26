import { beforeEach, describe, expect, test } from "bun:test";
import { Option } from "effect";
import { keystore, resetPhone } from "./testDoubles/phone";

/** Who may read, replace and end the stored session, and in what order. */

const state = await import("./sessionState");

const TOKEN_KEY = "jive.session.token";
const EXPIRY_KEY = "jive.session.expiresAt";
const at = (key: string) => Option.fromUndefinedOr(keystore.get(key));

beforeEach(resetPhone);

describe("the stored session", () => {
  test("is written under the names an installed app already uses", async () => {
    await state.rememberSession("first", 5);
    expect(Object.fromEntries(keystore)).toEqual({ [TOKEN_KEY]: "first", [EXPIRY_KEY]: "5" });
  });

  test("an installed app left behind is read", async () => {
    keystore.set(TOKEN_KEY, "left");
    expect(await state.sessionIsCurrent("left")).toBe(true);
    expect(await state.sessionIsCurrent("another")).toBe(false);
  });

  test("is current for no token once there is none, an empty one included", async () => {
    expect(await state.sessionIsCurrent("first")).toBe(false);
    expect(await state.sessionIsCurrent("")).toBe(false);
  });

  test("ends for its own token only, and tells who listens before it is deleted", async () => {
    await state.rememberSession("first", 5);
    const heard: Array<Option.Option<string>> = [];
    const stop = state.onSessionEnded(() => {
      heard.push(at(TOKEN_KEY));
    });
    await state.endSession("an-earlier-session");
    expect(at(TOKEN_KEY)).toEqual(Option.some("first"));
    expect(heard).toEqual([]);
    await state.endSession("first");
    await state.endSession("first");
    stop();
    expect(heard).toEqual([Option.some("first")]);
    expect(keystore.size).toBe(0);
  });

  test("stores a renewed expiry for its own token only", async () => {
    await state.rememberSession("first", 5);
    await state.writeSessionExpiry("an-earlier-session", 8);
    expect(at(EXPIRY_KEY)).toEqual(Option.some("5"));
    await state.writeSessionExpiry("first", 8);
    expect(at(EXPIRY_KEY)).toEqual(Option.some("8"));
  });
});

describe("what a session left on the device", () => {
  const hearChanges = () => {
    const heard = { times: 0 };
    return {
      heard,
      stop: state.onSessionChanged(() => {
        heard.times++;
      }),
    };
  };

  test("is deleted when another session replaces it, and stays when the same one is stored again", async () => {
    await state.rememberSession("first", 5);
    const { heard, stop } = hearChanges();
    keystore.set("jive.accountPreferences", "of the first");
    await state.rememberSession("first", 6);
    expect(heard.times).toBe(0);
    expect(at("jive.accountPreferences")).toEqual(Option.some("of the first"));
    await state.rememberSession("second", 7);
    stop();
    expect(heard.times).toBe(1);
    expect(at("jive.accountPreferences")).toEqual(Option.none());
  });

  test("is deleted when the session is found missing, and never while one is stored", async () => {
    await state.rememberSession("first", 5);
    const { heard, stop } = hearChanges();
    await state.forgetCachesIfSignedOut();
    expect(heard.times).toBe(0);
    expect(at(EXPIRY_KEY)).toEqual(Option.some("5"));
    keystore.delete(TOKEN_KEY);
    await state.forgetCachesIfSignedOut();
    stop();
    expect(heard.times).toBe(1);
    expect(at(EXPIRY_KEY)).toEqual(Option.none());
  });
});

describe("work for one session", () => {
  const runFor = (token: string, answer: string) => state.runForSession({ token, run: async () => answer });

  test("runs only while that session is stored", async () => {
    expect(await runFor("first", "ran")).toEqual(Option.none());
    await state.rememberSession("first", 5);
    expect(await runFor("first", "ran")).toEqual(Option.some("ran"));
    expect(await runFor("second", "ran")).toEqual(Option.none());
    expect(await runFor("first", "")).toEqual(Option.some(""));
  });

  test("finishes before the session can end or be replaced, and one that fails stops nothing after it", async () => {
    await state.rememberSession("first", 5);
    const order: Array<string> = [];
    const work = state.runForSession({
      token: "first",
      run: async () => {
        await Bun.sleep(10);
        order.push(Option.getOrElse(at(TOKEN_KEY), () => "gone"));
      },
    });
    const ending = state.endSession("first").then(() => order.push("ended"));
    await Promise.all([work, ending]);
    expect(order).toEqual(["first", "ended"]);

    await state.rememberSession("second", 5);
    const failing = state.runForSession({
      token: "second",
      run: async () => {
        throw new Error("Broken");
      },
    });
    await expect(failing).rejects.toThrow("Broken");
    expect(await state.sessionIsCurrent("second")).toBe(true);
  });
});
