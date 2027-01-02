import { beforeEach, describe, expect, mock, test } from "bun:test";
import { Option } from "effect";
import { keystore, notifications, resetPhone } from "../testDoubles/phone";
import { ABSENT } from "../testDoubles/absent";
import { playJiveServer } from "../testDoubles/test/jiveServer";
import packageJson from "../../package.json";

/** What a phone running an over-the-air update sends to `POST /device-check-in`, and what the reply does here. */

const actual = await import("expo-updates");
await mock.module("expo-updates", () => ({
  ...actual,
  isEmbeddedLaunch: false,
  updateId: "01a24d5e-7aff-71dc-af93-aae47b24a76a",
  createdAt: new Date(1_796_594_367_231),
}));

const jive = playJiveServer();
const { finishedChecks } = await import("../appUpdate");
const { checkIns } = await import("./checkIns");
const { rememberSession } = await import("../sessionState");

const SECRET = "s".repeat(43);
const ENDED = "Sign in again: this session has expired or was signed out.";
const storedToken = () => Option.fromUndefinedOr(keystore.get("jive.session.token"));

beforeEach(async () => {
  resetPhone();
  jive.reset();
  keystore.set("jive.device.secret", SECRET);
  await rememberSession("first", 5);
});

const RUNNING = `{"release":"${packageJson.version}","app":{"runtime":"0.11.0","channel":"production","update":{"id":"01a24d5e-7aff-71dc-af93-aae47b24a76a","publishedAt":1796594367231}`;
const START = `{"sessionToken":"first","deviceSecret":"${SECRET}","kind":"phone","osName":"Pixel 10 Pro"`;

test("the check-in is the JSON the server has always taken, with what isn't known left out", async () => {
  await checkIns.signedIn();
  expect(jive.checkIns).toEqual([`${START},"running":${RUNNING}}}}`]);
  notifications.granted = true;
  finishedChecks.record("upToDate");
  await checkIns.signedIn();
  expect(jive.checkIns.slice(1)).toEqual([`${START},"expoPushToken":"${notifications.token}","running":${RUNNING},"updateCheck":"upToDate"}}}`]);
});

test("a phone without a secret makes one and keeps it", async () => {
  keystore.set("jive.device.secret", "not a secret");
  await checkIns.signedIn();
  await checkIns.signedIn();
  const made = Option.getOrThrow(Option.fromUndefinedOr(keystore.get("jive.device.secret")));
  expect(made).toMatch(/^[A-Za-z0-9_-]{43}$/);
  expect(jive.checkIns.map((body) => body.includes(`"deviceSecret":"${made}"`))).toEqual([true, true]);
});

describe("the server's reply", () => {
  const checkInAnswered = async (status: number, body: unknown) => {
    jive.checkInReply = () => Response.json(body, { status });
    await checkIns.signedIn();
  };

  test("that the session ended ends it here", async () => {
    await checkInAnswered(403, { status: "refused", reason: ENDED });
    expect(storedToken()).toEqual(Option.none());
  });

  test.each([
    { name: "another refusal", status: 403, body: { status: "refused", reason: "This phone already gets another account's" } },
    { name: "a refusal without a reason", status: 403, body: { status: "refused" } },
    { name: "a 403 that is no refusal", status: 403, body: { status: "recorded", reason: ENDED } },
    { name: "a 403 with nothing in it", status: 403, body: ABSENT },
    { name: "a refusal under another status", status: 500, body: { status: "refused", reason: ENDED } },
    { name: "a check-in that was recorded", status: 200, body: { status: "recorded" } },
  ])("that is $name keeps it", async ({ status, body }) => {
    await checkInAnswered(status, body);
    expect(storedToken()).toEqual(Option.some("first"));
  });

  test("that isn't JSON changes nothing and fails nothing", async () => {
    jive.checkInReply = () => new Response("<html>", { status: 403 });
    await checkIns.signedIn();
    expect(storedToken()).toEqual(Option.some("first"));
  });
});
