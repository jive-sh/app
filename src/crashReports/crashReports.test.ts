import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { Option } from "effect";
import { ABSENT } from "../testDoubles/absent";
import { playJiveServer, Reply } from "../testDoubles/test/jiveServer";
import { keystore, resetPhone } from "../testDoubles/phone";
import packageJson from "../../package.json";

/** What an Android release keeps of a crash, and when it sends it. */

const RECOVERY = "ErrorRecovery: exception encountered: private error";
const RECOVERY_AT = Date.now() - 60_000;
const actual = await import("expo-updates");
const logs = {
  entries: [
    { timestamp: RECOVERY_AT - 5_000, message: "Another message", stacktrace: ABSENT },
    {
      timestamp: RECOVERY_AT,
      message: RECOVERY + ", stack:\nrender@1:429",
      updateId: "u-1",
      stacktrace: ["com.example.Module.run(Module.kt:81)", "private: text"],
    },
  ],
};
await mock.module("expo-updates", () => ({ ...actual, readLogEntriesAsync: async () => logs.entries }));

/** React Native's own handler of an exception nothing caught. */
const uncaught = {
  shown: new Array<unknown>(),
  handle: (cause: unknown, isFatal: boolean) => {
    uncaught.shown.push([cause, isFatal]);
  },
};
const handlers = { current: uncaught.handle };
Object.assign(globalThis, {
  __DEV__: false,
  ErrorUtils: {
    getGlobalHandler: () => handlers.current,
    setGlobalHandler: (handler: typeof uncaught.handle) => {
      handlers.current = handler;
    },
  },
});
afterAll(() => {
  Object.assign(globalThis, { __DEV__: true });
  Reflect.deleteProperty(globalThis, "ErrorUtils");
});

const jive = playJiveServer();
resetPhone();
const { flushCrashReports, reportWorkflowRenderError } = await import(".");
const { rememberSession } = await import("../sessionState");
const settle = () => Bun.sleep(30);
await settle();
/** What the first start after a recovery stored. */
const afterRecovery = Object.fromEntries(keystore);

const SLOT = "jive.crash.workflow-render";
const stored = (slot: string) => Option.fromUndefinedOr(keystore.get(slot));
const crash = () => Object.assign(new Error("a private message"), { stack: "Error: a private message\n    at draw (address at index.android.bundle:1:81)" });
const START = `{"kind":"workflow-render","at":`;
const REST = `,"release":"${packageJson.version}","runtime":"0.11.0","stack":["draw (index.android.bundle:1:81)","WorkflowList"]}`;

beforeEach(async () => {
  resetPhone();
  jive.reset();
  jive.answer("appCrashReports:record", true);
  await rememberSession("first", 5);
});

test("a crash is kept as the JSON earlier versions wrote, with no message in it", async () => {
  reportWorkflowRenderError(crash(), "\n    at WorkflowList");
  const kept = Option.getOrThrow(stored(SLOT));
  expect(kept.startsWith(START)).toBe(true);
  expect(kept.endsWith(REST)).toBe(true);
  expect(kept).not.toContain("private");
});

describe("a kept crash", () => {
  const slot = (at: number) => `${START}${at}${REST}`;

  test("is sent once the phone has checked in, and then forgotten", async () => {
    const at = Date.now() - 1_000;
    keystore.set(SLOT, slot(at));
    flushCrashReports("first", "secret");
    await settle();
    expect(jive.callsOf("appCrashReports:record")).toEqual([{ sessionToken: "first", deviceSecret: "secret", report: JSON.parse(slot(at)) }]);
    expect(stored(SLOT)).toEqual(Option.some(""));
    flushCrashReports("first", "secret");
    await settle();
    expect(jive.callsOf("appCrashReports:record").length).toBe(1);
  });

  test("older than a week is forgotten without being sent", async () => {
    keystore.set(SLOT, slot(Date.now() - 8 * 24 * 60 * 60_000));
    flushCrashReports("first", "secret");
    await settle();
    expect(jive.callsOf("appCrashReports:record")).toEqual([]);
    expect(stored(SLOT)).toEqual(Option.some(""));
  });

  test.each([
    { name: "the server doesn't take it", token: "first", reply: Reply.Answers({ value: false }) },
    { name: "the server can't be reached", token: "first", reply: Reply.Unreachable() },
    { name: "another session is stored now", token: "an-earlier-session", reply: Reply.Answers({ value: true }) },
  ])("stays when $name", async ({ token, reply }) => {
    const kept = slot(Date.now());
    keystore.set(SLOT, kept);
    jive.reply("appCrashReports:record", () => reply);
    flushCrashReports(token, "secret");
    await settle();
    expect(stored(SLOT)).toEqual(Option.some(kept));
  });

  test("the server doesn't take holds back the ones after it", async () => {
    keystore.set(SLOT, slot(Date.now()));
    keystore.set("jive.crash.uncaught-js", slot(Date.now()));
    jive.answer("appCrashReports:record", false);
    flushCrashReports("first", "secret");
    await settle();
    expect(jive.callsOf("appCrashReports:record").length).toBe(1);
  });
});

test("an exception nothing caught is kept, and still reaches React Native's own handler", () => {
  const cause = crash();
  handlers.current(cause, true);
  expect(uncaught.shown).toEqual([[cause, true]]);
  expect(Option.getOrThrow(stored("jive.crash.uncaught-js"))).toContain(`"stack":["draw (index.android.bundle:1:81)"]`);
});

test("Expo's own recovery is kept once, from its log", () => {
  expect(afterRecovery).toEqual({
    "jive.crash.expo-recovery": `{"kind":"expo-recovery","at":${RECOVERY_AT},"runtime":"0.11.0","updateId":"u-1","stack":["render (index.android.bundle:1:429)","com.example.Module.run(Module.kt:81)"]}`,
    "jive.crash.lastExpoReport": String(RECOVERY_AT),
    "jive.crash.lastExpoScriptReport": String(RECOVERY_AT),
  });
});
