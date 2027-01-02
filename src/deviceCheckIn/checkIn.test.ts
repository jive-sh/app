import { describe, expect, test } from "bun:test";
import { Option } from "effect";
import { ignore } from "../ignore";
import { createCheckIns, writeCheckIn, type CheckInBody, type RunningReport } from "./checkIn";
import type { ThisDevice } from "./interface";

const APP = {
  runtime: "0.5.0",
  maybeChannel: Option.some("production"),
  maybeUpdate: Option.some({ id: "01a24d5e-7aff-71dc-af93-aae47b24a76a", publishedAt: 1796594367231 }),
  maybeUpdateCheck: Option.none<string>(),
};
const RUNNING: RunningReport = { release: "0.42.0", maybeApp: Option.some(APP) };
const afterCheck = (outcome: string): RunningReport => ({ release: "0.42.0", maybeApp: Option.some({ ...APP, maybeUpdateCheck: Option.some(outcome) }) });
const updateChecksOf = (posted: ReadonlyArray<CheckInBody>) =>
  posted.map(({ running }) => Option.flatMap(running.maybeApp, ({ maybeUpdateCheck }) => maybeUpdateCheck));

interface Change {
  readonly maybeToken: Option.Option<string>;
  readonly push: () => Promise<Option.Option<string>>;
  readonly fails: boolean;
  readonly visible: () => boolean;
}
const USUAL: Change = { maybeToken: Option.some("jive_session"), push: async () => Option.none(), fails: false, visible: () => true };

const world = ({ maybeToken, push, fails, visible }: Change = USUAL) => {
  const posted: Array<CheckInBody> = [];
  const state = { now: 1_000_000, maybeToken, running: RUNNING };
  const device: ThisDevice = { kind: "phone", osName: "Pixel 10 Pro", readSecret: async () => "s".repeat(43), getPushToken: push };
  const checkIns = createCheckIns({
    device,
    getSessionToken: async () => state.maybeToken,
    running: () => state.running,
    post: async (body) => {
      posted.push(body);
      if (fails) throw new Error("no network");
    },
    now: () => state.now,
    isVisible: visible,
  });
  return { posted, state, checkIns };
};
const BODY: CheckInBody = {
  sessionToken: "jive_session",
  deviceSecret: "s".repeat(43),
  kind: "phone",
  osName: "Pixel 10 Pro",
  maybeExpoPushToken: Option.none(),
  running: RUNNING,
};
const PUSHED: CheckInBody = { ...BODY, maybeExpoPushToken: Option.some("ExponentPushToken[x]") };

test("a check-in's JSON leaves out what the device has nothing for", () => {
  const start = `{"sessionToken":"jive_session","deviceSecret":"${"s".repeat(43)}","kind":"phone","osName":"Pixel 10 Pro"`;
  expect(writeCheckIn({ ...BODY, running: { release: "0.42.0", maybeApp: Option.none() } })).toBe(`${start},"running":{"release":"0.42.0"}}`);
  const builtIn = { runtime: "0.5.0", maybeChannel: Option.none(), maybeUpdate: Option.none(), maybeUpdateCheck: Option.none() };
  expect(writeCheckIn({ ...PUSHED, running: { release: "0.42.0", maybeApp: Option.some(builtIn) } })).toBe(
    `${start},"expoPushToken":"ExponentPushToken[x]","running":{"release":"0.42.0","app":{"runtime":"0.5.0"}}}`,
  );
});

describe("a device's check-in", () => {
  test("says what the device is, with no push token when it may not notify", async () => {
    const { posted, checkIns } = world();
    await checkIns.seen();
    expect(posted).toEqual([BODY]);
  });

  test("carries the push token when the phone may already notify, and goes without it when that can't be read", async () => {
    const allowed = world({ ...USUAL, push: async () => Option.some("ExponentPushToken[x]") });
    await allowed.checkIns.seen();
    expect(allowed.posted).toEqual([PUSHED]);
    const broken = world({
      ...USUAL,
      push: async () => {
        throw new Error("no Firebase");
      },
    });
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
    const push = Promise.withResolvers<Option.Option<string>>();
    const { posted, checkIns } = world({
      ...USUAL,
      visible: () => visible,
      push: () => {
        prepared.resolve();
        return push.promise;
      },
    });
    await checkIns.seen();
    visible = true;
    const check = checkIns.seen();
    await prepared.promise;
    visible = false;
    push.resolve(Option.some("ExponentPushToken[x]"));
    await check;
    expect(posted).toEqual([]);
    visible = true;
    await checkIns.seen();
    expect(posted).toEqual([PUSHED]);
  });

  test("is not made for a session that ended while reading the device", async () => {
    const { posted, state, checkIns } = world({
      ...USUAL,
      push: async () => {
        state.maybeToken = Option.some("another_session");
        return Option.none();
      },
    });
    await checkIns.seen();
    expect(posted).toEqual([]);
  });

  test("is made at once when an update check finishes, within the minute, saying what the check ended in", async () => {
    const { posted, state, checkIns } = world();
    await checkIns.seen();
    state.running = afterCheck("failedHereBefore");
    state.now += 1_000;
    await checkIns.updateChecked();
    expect(updateChecksOf(posted)).toEqual([Option.none(), Option.some("failedHereBefore")]);
  });

  test("an update check finishing while one is being made is said in another after it", async () => {
    const answered = Promise.withResolvers<void>();
    const { posted, state, checkIns } = world({ ...USUAL, push: () => answered.promise.then(() => Option.none()) });
    const first = checkIns.seen();
    state.running = afterCheck("upToDate");
    const second = checkIns.updateChecked();
    answered.resolve();
    await Promise.all([first, second]);
    expect(updateChecksOf(posted)).toEqual([Option.some("upToDate"), Option.some("upToDate")]);
  });

  test("is not made signed out, and that doesn't count as one", async () => {
    const { posted, state, checkIns } = world({ ...USUAL, maybeToken: Option.none() });
    await checkIns.seen();
    expect(posted).toEqual([]);
    state.maybeToken = Option.some("jive_session");
    await checkIns.seen();
    expect(posted.length).toBe(1);
  });

  test("being made is waited for, and only for a while", async () => {
    let answer = () => {};
    const order: Array<string> = [];
    const checkIns = createCheckIns({
      device: { kind: "browser", osName: "Chrome on Linux", readSecret: async () => "s".repeat(43), getPushToken: async () => Option.none() },
      getSessionToken: async () => Option.some("jive_session"),
      running: () => ({ release: "0.42.0", maybeApp: Option.none() }),
      isVisible: () => true,
      post: () =>
        new Promise<void>((resolve) => {
          answer = () => {
            order.push("answered");
            resolve();
          };
        }),
      now: () => 0,
    });
    await checkIns.settled();
    checkIns.signedIn().catch(ignore);
    const waited = checkIns.settled().then(() => order.push("read"));
    await Bun.sleep(20);
    answer();
    await waited;
    expect(order).toEqual(["answered", "read"]);
    checkIns.signedIn().catch(ignore);
    const start = Date.now();
    await checkIns.settled();
    expect(Date.now() - start).toBeGreaterThanOrEqual(2900);
    expect(Date.now() - start).toBeLessThan(4500);
  });

  test("that fails is dropped without an error", async () => {
    const { posted, checkIns } = world({ ...USUAL, fails: true });
    await checkIns.signedIn();
    await checkIns.seen();
    expect(posted.length).toBe(1);
  });
});
