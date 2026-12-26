import { expect, test } from "bun:test";
import { Array as Arr, Option } from "effect";
import { createSessionRenewal, type Renewal } from "./sessionRenewal";

function fixture() {
  let token = "first";
  let expiresAt = 0;
  let time = 0;
  let visible = true;
  const calls: string[] = [];
  const replies: Array<ReturnType<typeof Promise.withResolvers<Option.Option<Renewal>>>> = [];
  const renewal = createSessionRenewal({
    isVisible: () => visible,
    isCurrent: async (candidate) => candidate === token,
    requestRenewal(candidate) {
      calls.push(candidate);
      const reply = Promise.withResolvers<Option.Option<Renewal>>();
      replies.push(reply);
      return reply.promise;
    },
    async storeExpiry(candidate, expiry) {
      if (candidate === token) expiresAt = expiry;
    },
    async end(candidate) {
      if (candidate === token) {
        token = "";
        expiresAt = 0;
      }
    },
    now: () => time,
  });
  const begin = async (trigger: "activity" | "foreground", current = token) => {
    const finished = renewal.renew(current, trigger);
    await Promise.resolve();
    return { finished };
  };
  return {
    renewal,
    calls,
    begin,
    /** The reply to the request made `index` requests after the first. */
    reply: (index: number) => Arr.getUnsafe(replies, index),
    setTime: (now: number) => {
      time = now;
    },
    setVisible: (value: boolean) => {
      visible = value;
    },
    select: (nextToken: string, expiry: number) => {
      token = nextToken;
      expiresAt = expiry;
    },
    stored: () => ({ token, expiresAt }),
  };
}

const renewed = (sessionExpiresAt: number) => Option.some({ username: "example", sessionExpiresAt });

test("a foreground renewal and concurrent reads share one response", async () => {
  const f = fixture();
  const { finished: launch } = await f.begin("foreground");
  const { finished: read } = await f.begin("activity");
  const { finished: resumed } = await f.begin("foreground");
  expect(f.calls).toEqual(["first"]);
  f.reply(0).resolve(renewed(601_000));
  await Promise.all([launch, read, resumed]);
  expect(f.stored()).toEqual({ token: "first", expiresAt: 601_000 });
});

test("activity waits five minutes, while a foreground return can renew sooner", async () => {
  const f = fixture();
  f.renewal.opened("first");
  f.setTime(299_999);
  await f.renewal.renew("first", "activity");
  expect(f.calls).toEqual([]);
  f.setTime(300_000);
  const { finished: read } = await f.begin("activity");
  f.reply(0).resolve(renewed(900_000));
  await read;
  f.setTime(300_001);
  const { finished: resumed } = await f.begin("foreground");
  f.reply(1).resolve(renewed(900_001));
  await resumed;
  expect(f.calls).toEqual(["first", "first"]);
});

test("a hidden view and a request for a previous token do not renew", async () => {
  const f = fixture();
  f.setVisible(false);
  await f.renewal.renew("first", "foreground");
  const aboutToHide = f.renewal.renew("first", "activity");
  await aboutToHide;
  f.setVisible(true);
  const checkingStorage = f.renewal.renew("first", "activity");
  f.setVisible(false);
  await checkingStorage;
  f.setVisible(true);
  await f.renewal.renew("stale", "activity");
  expect(f.calls).toEqual([]);
});

test("a reply without a session ends the current one, and late replies leave other sessions alone", async () => {
  const f = fixture();
  const first = await f.begin("foreground");
  f.select("second", 123);
  const second = await f.begin("foreground");
  f.reply(0).resolve(renewed(456));
  await first.finished;
  expect(f.stored()).toEqual({ token: "second", expiresAt: 123 });
  f.select("third", 789);
  f.reply(1).resolve(Option.none());
  await second.finished;
  expect(f.stored()).toEqual({ token: "third", expiresAt: 789 });
  const third = await f.begin("foreground");
  f.reply(2).resolve(Option.none());
  await third.finished;
  expect(f.stored()).toEqual({ token: "", expiresAt: 0 });
});

test("a network failure preserves the session and stays rate-limited by the attempt", async () => {
  const f = fixture();
  f.select("first", 200);
  const { finished } = await f.begin("foreground");
  f.reply(0).reject(new Error("Offline"));
  await expect(finished).rejects.toThrow("Offline");
  await f.renewal.renew("first", "activity");
  expect(f.calls).toEqual(["first"]);
  expect(f.stored()).toEqual({ token: "first", expiresAt: 200 });
});
