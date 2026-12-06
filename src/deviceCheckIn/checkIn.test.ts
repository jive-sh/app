import { describe, expect, test } from "bun:test";
import { createCheckIns, type CheckInBody, type RunningReport } from "./checkIn";
import type { ThisDevice } from "./interface";

const RUNNING: RunningReport = { release: "0.42.0", app: { runtime: "0.5.0", channel: "production", update: { id: "01a24d5e-7aff-71dc-af93-aae47b24a76a", publishedAt: 1796594367231 } } };

const world = (change: { readonly token?: string | undefined; readonly push?: () => Promise<string | undefined>; readonly fails?: boolean; readonly visible?: () => boolean } = {}) => {
  const posted: Array<CheckInBody> = [];
  const state = { now: 1_000_000, token: "token" in change ? change.token : "jive_session", running: RUNNING as RunningReport };
  const device: ThisDevice = { kind: "phone", osName: "Pixel 10 Pro", readSecret: async () => "s".repeat(43), readPushToken: change.push ?? (async () => undefined) };
  const checkIns = createCheckIns({
    device,
    readSessionToken: async () => state.token,
    running: () => state.running,
    post: async (body) => { posted.push(body); if (change.fails === true) throw new Error("no network"); },
    now: () => state.now,
    ...(change.visible === undefined ? {} : { isVisible: change.visible }),
  });
  return { posted, state, checkIns };
};
const BODY: CheckInBody = { sessionToken: "jive_session", deviceSecret: "s".repeat(43), kind: "phone", osName: "Pixel 10 Pro", running: RUNNING };

describe("a device's check-in", () => {
  test("says what the device is, with no push token when it may not notify", async () => {
    const { posted, checkIns } = world();
    await checkIns.seen();
    expect(posted).toEqual([BODY]);
  });

  test("carries the push token when the phone may already notify, and goes without it when that can't be read", async () => {
    const allowed = world({ push: async () => "ExponentPushToken[x]" });
    await allowed.checkIns.seen();
    expect(allowed.posted).toEqual([{ ...BODY, expoPushToken: "ExponentPushToken[x]" }]);
    const broken = world({ push: async () => { throw new Error("no Firebase"); } });
    await broken.checkIns.seen();
    expect(broken.posted).toEqual([BODY]);
  });

  test("is made at most once a minute on coming to the front, and at once after a sign-in", async () => {
    const { posted, state, checkIns } = world();
    await checkIns.seen();
    state.now += 59_999;
    await checkIns.seen();
    expect(posted.length).toBe(1);
    await checkIns.signedIn();
    expect(posted.length).toBe(2);
    state.now += 59_999;
    await checkIns.seen();
    expect(posted.length).toBe(2);
    state.now += 1;
    await checkIns.seen();
    expect(posted.length).toBe(3);
  });

  test("goes through neither a hidden launch nor a check-in hidden while reading the device", async () => {
    let visible = false;
    const prepared = Promise.withResolvers<void>();
    const push = Promise.withResolvers<string>();
    const { posted, checkIns } = world({
      visible: () => visible,
      push: () => { prepared.resolve(); return push.promise; },
    });
    await checkIns.seen();
    visible = true;
    const check = checkIns.seen();
    await prepared.promise;
    visible = false;
    push.resolve("ExponentPushToken[x]");
    await check;
    expect(posted).toEqual([]);
    visible = true;
    await checkIns.seen();
    expect(posted).toEqual([{ ...BODY, expoPushToken: "ExponentPushToken[x]" }]);
  });

  test("is made at once when an update check finishes, within the minute, saying what the check ended in", async () => {
    const { posted, state, checkIns } = world();
    await checkIns.seen();
    state.running = { ...RUNNING, app: { ...RUNNING.app!, updateCheck: "failedHereBefore" } };
    state.now += 1_000;
    await checkIns.updateChecked();
    expect(posted.map(({ running }) => running.app?.updateCheck)).toEqual([undefined, "failedHereBefore"]);
  });

  test("an update check finishing while one is being made is said in another after it", async () => {
    const answered = Promise.withResolvers<void>();
    const { posted, state, checkIns } = world({ push: () => answered.promise.then(() => undefined) });
    const first = checkIns.seen();
    state.running = { ...RUNNING, app: { ...RUNNING.app!, updateCheck: "upToDate" } };
    const second = checkIns.updateChecked();
    answered.resolve();
    await Promise.all([first, second]);
    expect(posted.map(({ running }) => running.app?.updateCheck)).toEqual(["upToDate", "upToDate"]);
  });

  test("is not made signed out, and that doesn't count as one", async () => {
    const { posted, state, checkIns } = world({ token: undefined });
    await checkIns.seen();
    expect(posted).toEqual([]);
    state.token = "jive_session";
    await checkIns.seen();
    expect(posted.length).toBe(1);
  });

  test("being made is waited for, and only for a while", async () => {
    let answer = () => undefined as void;
    const order: Array<string> = [];
    const checkIns = createCheckIns({
      device: { kind: "browser", osName: "Chrome on Linux", readSecret: async () => "s".repeat(43), readPushToken: async () => undefined },
      readSessionToken: async () => "jive_session",
      running: () => ({ release: "0.42.0" }),
      post: () => new Promise<void>((resolve) => { answer = () => { order.push("answered"); resolve(); }; }),
      now: () => 0,
    });
    await checkIns.settled();
    void checkIns.signedIn();
    const waited = checkIns.settled().then(() => order.push("read"));
    await Bun.sleep(20);
    answer();
    await waited;
    expect(order).toEqual(["answered", "read"]);
    void checkIns.signedIn();
    const start = Date.now();
    await checkIns.settled();
    expect(Date.now() - start).toBeGreaterThanOrEqual(2900);
    expect(Date.now() - start).toBeLessThan(4500);
  });

  test("that fails is dropped without an error", async () => {
    const { posted, checkIns } = world({ fails: true });
    await checkIns.signedIn();
    await checkIns.seen();
    expect(posted.length).toBe(1);
  });
});
