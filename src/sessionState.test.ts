import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { Option } from "effect";
import { holds } from "./appUpdate/holds";
import { formatFailure } from "./problem";
import { keystore, refusedWrites, resetPhone, slowKeys, slowWrites } from "./testDoubles/phone";

/** Who may read, replace and end the stored session, and in what order. */

const state = await import("./sessionState");
const { deviceCredentials } = await import("./device");
const { getLastPlace, saveLastPlace } = await import("./place/storage");

const TOKEN_KEY = "jive.session.token";
const EXPIRY_KEY = "jive.session.expiresAt";
const PLACE_KEY = "jive.session.place";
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

  test("ends for its own token only, and tells who listens once it is deleted", async () => {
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
    expect(heard).toEqual([Option.none()]);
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

describe("a deletion that fails", () => {
  const UNFINISHED = "Some of the last account’s data couldn’t be deleted from this device.";
  /** The app opened again on the same phone: what is stored is still there, and nothing is remembered. */
  const openAgain = () => state.createSessionState({ limitMs: 1_000, credentials: deviceCredentials });
  /** Signed in with a page saved, and what each end of the session says about the rest. */
  const signedInOnAPage = async () => {
    await state.rememberSession("first", 5);
    await state.runForSession({ token: "first", run: () => saveLastPlace("first page") });
    const ends: Array<"finished" | "unfinished"> = [];
    const stop = state.onSessionEnded((maybeUnfinished) => {
      ends.push(Option.isNone(maybeUnfinished) ? "finished" : "unfinished");
    });
    return { ends, stop };
  };

  test("is tried again at once, and one that then works leaves nothing", async () => {
    const { ends, stop } = await signedInOnAPage();
    for (const key of [TOKEN_KEY, PLACE_KEY, EXPIRY_KEY]) refusedWrites.set(key, 2);
    await state.endSession("first");
    stop();
    expect(ends).toEqual(["finished"]);
    expect(keystore.size).toBe(0);
  });

  test("leaves nobody signed in, is never told as finished, and keeps the next session out until it works, also after the app is opened again", async () => {
    const { ends, stop } = await signedInOnAPage();
    refusedWrites.set(PLACE_KEY, Infinity);
    await expect(state.endSession("first")).rejects.toThrow(UNFINISHED);
    stop();
    expect(ends).toEqual(["unfinished"]);
    expect(Object.fromEntries(keystore)).toEqual({ [PLACE_KEY]: "first page" });

    const reopened = openAgain();
    await expect(reopened.forgetCachesIfSignedOut()).rejects.toThrow(UNFINISHED);
    await expect(reopened.rememberSession("second", 6)).rejects.toThrow(UNFINISHED);
    expect(await reopened.getSessionToken()).toEqual(Option.none());

    refusedWrites.clear();
    await reopened.rememberSession("second", 6);
    expect(Object.fromEntries(keystore)).toEqual({ [TOKEN_KEY]: "second", [EXPIRY_KEY]: "6" });
  });

  test("of the token is told to nobody as signed out, and what the session left goes all the same", async () => {
    const { ends, stop } = await signedInOnAPage();
    refusedWrites.set(TOKEN_KEY, Infinity);
    await expect(state.endSession("first")).rejects.toThrow("The keystore refused");
    expect(ends).toEqual([]);
    expect(Object.fromEntries(keystore)).toEqual({ [TOKEN_KEY]: "first" });

    refusedWrites.clear();
    await state.endSession("first");
    stop();
    expect(ends).toEqual(["finished"]);
    expect(keystore.size).toBe(0);
  });

  test("of what somebody else keeps for the session keeps the next one from replacing it", async () => {
    await state.rememberSession("first", 5);
    const kept = { deletes: false };
    const stop = state.onSessionChanged(() => {
      if (!kept.deletes) throw new Error("Busy");
    });
    await expect(state.rememberSession("second", 6)).rejects.toThrow(UNFINISHED);
    expect(at(TOKEN_KEY)).toEqual(Option.some("first"));
    kept.deletes = true;
    await state.rememberSession("second", 6);
    stop();
    expect(at(TOKEN_KEY)).toEqual(Option.some("second"));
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

describe("a storage call that doesn't settle in time", () => {
  const LIMIT_MS = 30;
  const STUCK = "Your device’s secure storage didn’t respond.";
  /** Long enough for anything a late call set off to have happened. */
  const passTime = () => Bun.sleep(2 * LIMIT_MS);

  interface StuckCall {
    /** The storage answers new calls again, and still not the one that is stuck. */
    workAgain(): void;
    /** The call that is stuck happens after all. */
    settle(): Promise<void>;
  }
  const stuckCalls: Array<StuckCall> = [];
  /** From now on, what is asked of `key` gets no answer. */
  const stick = (slow: Map<string, Promise<void>>, key: string): StuckCall => {
    const answer = Promise.withResolvers<void>();
    slow.set(key, answer.promise);
    const workAgain = () => {
      slow.delete(key);
    };
    const stuckCall = {
      workAgain,
      async settle() {
        workAgain();
        answer.resolve();
        await Bun.sleep(1);
      },
    };
    stuckCalls.push(stuckCall);
    return stuckCall;
  };
  afterEach(async () => {
    for (const stuckCall of stuckCalls.splice(0)) await stuckCall.settle();
  });

  /** A session state of its own, so that no other test waits for what is stuck in it. */
  const signedInAs = async (token: string) => {
    const session = state.createSessionState({ limitMs: LIMIT_MS, credentials: deviceCredentials });
    await session.rememberSession(token, 5);
    return session;
  };

  test("says so, and once the storage works again every request does, though a read is never answered", async () => {
    const session = await signedInAs("first");
    const reading = stick(slowKeys, TOKEN_KEY);
    const message = await session.getSessionToken().then(
      () => "",
      (cause: unknown) => formatFailure(cause, "Couldn’t load your account."),
    );
    expect(message).toBe(`Couldn’t load your account. ${STUCK} Try again. If that doesn’t work, restart your device.`);

    reading.workAgain();
    expect(await session.getSessionToken()).toEqual(Option.some("first"));
    expect(await session.sessionIsCurrent("first")).toBe(true);
    expect(await session.runForSession({ token: "first", run: async () => "ran" })).toEqual(Option.some("ran"));
    await session.rememberSession("second", 6);
    await reading.settle();
    expect(await session.getSessionToken()).toEqual(Option.some("second"));
  });

  test("ends every request waiting behind it at the same moment", async () => {
    const session = await signedInAs("first");
    stick(slowKeys, TOKEN_KEY);
    const ended: Array<string> = [];
    const requests = ["one", "two", "three"].map((name) => session.getSessionToken().catch(() => ended.push(name)));
    await Promise.race(requests);
    await Bun.sleep(0);
    expect(ended).toEqual(["one", "two", "three"]);
  });

  test("doesn't let a sign-out waiting behind it happen later, after it was said to have failed", async () => {
    const session = await signedInAs("first");
    const reading = stick(slowKeys, TOKEN_KEY);
    const [read, signOut] = await Promise.allSettled([session.getSessionToken(), session.endSession("first")]);
    expect([read.status, signOut.status]).toEqual(["rejected", "rejected"]);
    await reading.settle();
    await passTime();
    expect(at(TOKEN_KEY)).toEqual(Option.some("first"));
  });

  test("storing a session late never replaces a newer one, and until then nothing is done for either", async () => {
    const session = await signedInAs("first");
    const storing = stick(slowWrites, TOKEN_KEY);
    await expect(session.rememberSession("second", 6)).rejects.toThrow(STUCK);
    storing.workAgain();
    const ran: Array<string> = [];
    const runFor = (token: string) => session.runForSession({ token, run: async () => ran.push(token) });
    await expect(session.getSessionToken()).rejects.toThrow(STUCK);
    await expect(session.sessionIsCurrent("first")).rejects.toThrow(STUCK);
    await expect(runFor("first")).rejects.toThrow(STUCK);
    await expect(runFor("second")).rejects.toThrow(STUCK);
    await expect(session.endSession("first")).rejects.toThrow(STUCK);
    await expect(session.rememberSession("third", 7)).rejects.toThrow(STUCK);
    expect(ran).toEqual([]);

    await storing.settle();
    expect(at(TOKEN_KEY)).toEqual(Option.some("second"));
    await session.rememberSession("third", 7);
    await passTime();
    expect(Object.fromEntries(keystore)).toEqual({ [TOKEN_KEY]: "third", [EXPIRY_KEY]: "7" });
  });

  test("deleting a session late is never told as signed out, and never ends a newer one", async () => {
    const session = await signedInAs("first");
    let ended = 0;
    session.onSessionEnded(() => {
      ended++;
    });
    const deleting = stick(slowWrites, TOKEN_KEY);
    await expect(session.endSession("first")).rejects.toThrow(STUCK);
    deleting.workAgain();
    await expect(session.rememberSession("second", 6)).rejects.toThrow(STUCK);
    expect(at(TOKEN_KEY)).toEqual(Option.some("first"));

    await deleting.settle();
    expect(at(TOKEN_KEY)).toEqual(Option.none());
    await session.rememberSession("second", 6);
    await session.endSession("first");
    await passTime();
    expect(at(TOKEN_KEY)).toEqual(Option.some("second"));
    expect(ended).toBe(0);
  });

  test("deleting what a session left late keeps nobody signed in, and takes nothing from a newer session", async () => {
    const session = await signedInAs("first");
    await session.runForSession({ token: "first", run: () => saveLastPlace("first page") });
    const ends: Array<"finished" | "unfinished"> = [];
    session.onSessionEnded((maybeUnfinished) => {
      ends.push(Option.isNone(maybeUnfinished) ? "finished" : "unfinished");
    });
    const deleting = stick(slowWrites, PLACE_KEY);
    await expect(session.endSession("first")).rejects.toThrow("Some of the last account’s data couldn’t be deleted from this device.");
    expect(ends).toEqual(["unfinished"]);
    expect(at(TOKEN_KEY)).toEqual(Option.none());
    deleting.workAgain();
    await expect(session.rememberSession("second", 6)).rejects.toThrow(STUCK);
    expect(at(PLACE_KEY)).toEqual(Option.some("first page"));

    await deleting.settle();
    await session.rememberSession("second", 6);
    await session.runForSession({ token: "second", run: () => saveLastPlace("second page") });
    await passTime();
    expect(Object.fromEntries(keystore)).toEqual({ [TOKEN_KEY]: "second", [EXPIRY_KEY]: "6", [PLACE_KEY]: "second page" });
  });

  test("storing a renewed expiry late never extends a newer session", async () => {
    const session = await signedInAs("first");
    const storing = stick(slowWrites, EXPIRY_KEY);
    await expect(session.writeSessionExpiry("first", 99)).rejects.toThrow(STUCK);
    storing.workAgain();
    await expect(session.rememberSession("second", 6)).rejects.toThrow(STUCK);
    await storing.settle();
    await session.rememberSession("second", 6);
    await passTime();
    expect(Object.fromEntries(keystore)).toEqual({ [TOKEN_KEY]: "second", [EXPIRY_KEY]: "6" });
  });

  test("in the work for one session leaves nothing to the next session", async () => {
    const session = await signedInAs("first");
    const saving = stick(slowWrites, PLACE_KEY);
    await expect(session.runForSession({ token: "first", run: () => saveLastPlace("first page") })).rejects.toThrow(STUCK);
    saving.workAgain();
    await expect(session.rememberSession("second", 6)).rejects.toThrow(STUCK);
    await saving.settle();
    expect(at(PLACE_KEY)).toEqual(Option.some("first page"));
    await session.rememberSession("second", 6);
    await passTime();
    expect(at(PLACE_KEY)).toEqual(Option.none());
  });

  test("in a read for one session holds off no restart into an update, and no later call", async () => {
    const session = await signedInAs("first");
    const reading = stick(slowKeys, PLACE_KEY);
    await expect(session.readForSession({ token: "first", run: getLastPlace })).rejects.toThrow(STUCK);
    expect(holds.getHolding()).not.toContain("save");
    expect(await session.getSessionToken()).toEqual(Option.some("first"));
    reading.workAgain();
    await session.runForSession({ token: "first", run: () => saveLastPlace("first page") });
    expect(await session.readForSession({ token: "first", run: getLastPlace })).toEqual(Option.some(Option.some("first page")));
    expect(await session.readForSession({ token: "second", run: getLastPlace })).toEqual(Option.none());
  });

  test("holds off a restart into an update until a late write has settled", async () => {
    const session = await signedInAs("first");
    const storing = stick(slowWrites, EXPIRY_KEY);
    await expect(session.writeSessionExpiry("first", 8)).rejects.toThrow(STUCK);
    expect(holds.getHolding()).toContain("save");
    await storing.settle();
    expect(holds.getHolding()).not.toContain("save");
  });

  test("puts the token in no other key, no log and no error", async () => {
    const SECRET = "jive_secret_token";
    const logs = (["log", "info", "warn", "error"] as const).map((level) => spyOn(console, level).mockImplementation(() => {}));
    try {
      const session = await signedInAs("first");
      const storing = stick(slowWrites, TOKEN_KEY);
      const problem = await session.rememberSession(SECRET, 6).then(
        () => "",
        (cause: unknown) => String(cause) + JSON.stringify(cause),
      );
      expect(problem).toContain(STUCK);
      expect(problem).not.toContain(SECRET);
      await storing.settle();
      expect([...keystore].filter(([key, value]) => (key + value).includes(SECRET))).toEqual([[TOKEN_KEY, SECRET]]);
      expect(JSON.stringify(logs.map((log) => log.mock.calls))).not.toContain(SECRET);
    } finally {
      for (const log of logs) log.mockRestore();
    }
  });
});
