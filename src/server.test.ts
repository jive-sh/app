import { beforeEach, describe, expect, test } from "bun:test";
import { api } from "@jive-sh/server-client";
import { Option } from "effect";
import { keystore, resetPhone } from "./testDoubles/phone";
import { ABSENT } from "./testDoubles/absent";
import { playJiveServer, Reply } from "./testDoubles/test/jiveServer";

/** What every call to Jive's server does with the session it carries, whichever page made it. */

const jive = playJiveServer();
const { getSessionAccount, recordSessionActivity, server, serverWithoutRenewal } = await import("./server");
const { rememberSession } = await import("./sessionState");

const ENDED = "The session token opens no live session. Sign in again.";
const EXPIRED = "Sign in again: this session has expired or was signed out.";
const storedToken = () => Option.fromUndefinedOr(keystore.get("jive.session.token"));
/** Lets a renewal nobody waits for finish. */
const settle = () => Bun.sleep(20);

let sessions = 0;
let current = "";
beforeEach(async () => {
  resetPhone();
  jive.reset();
  // Renewals are paced by the session, so each test has one of its own.
  current = "session-" + ++sessions;
  jive.answer("sessions:renew", { username: "amber", sessionExpiresAt: 9 });
  await rememberSession(current, 5);
});

const rename = (sessionToken: string): Promise<unknown> =>
  serverWithoutRenewal.mutation(api.linkedDevices.rename, { sessionToken, deviceId: "d1", name: "Laptop" });

describe("a call the server answers", () => {
  test.each([ENDED, EXPIRED])("with %s ends the session, and still fails", async (reason) => {
    jive.reply("linkedDevices:rename", () => Reply.Refuses({ reason }));
    await expect(rename(current)).rejects.toMatchObject({ data: reason });
    expect(storedToken()).toEqual(Option.none());
  });

  test.each([
    { reply: Reply.Refuses({ reason: "That device is not one of this account's devices." }) },
    { reply: Reply.Breaks() },
    { reply: Reply.Unreachable() },
    { reply: Reply.Unanswered() },
  ])("$reply._tag for another reason keeps the session", async ({ reply }) => {
    jive.reply("linkedDevices:rename", () => reply);
    await expect(rename(current)).rejects.toThrow();
    expect(storedToken()).toEqual(Option.some(current));
  });

  test("for a session that was replaced since leaves the new one alone", async () => {
    jive.reply("linkedDevices:rename", () => Reply.Refuses({ reason: ENDED }));
    await expect(rename("an-earlier-session")).rejects.toMatchObject({ data: ENDED });
    expect(storedToken()).toEqual(Option.some(current));
  });

  test("that carries no session ends none", async () => {
    jive.reply("auth:signInOptions", () => Reply.Refuses({ reason: ENDED }));
    await expect(server.action(api.auth.signInOptions, {})).rejects.toMatchObject({ data: ENDED });
    expect(storedToken()).toEqual(Option.some(current));
  });
});

describe("an answer that says refused", () => {
  const refused = async (answer: unknown) => {
    jive.answer("linkedDevices:rename", answer);
    return await rename(current);
  };
  test.each([ENDED, EXPIRED])("because %s ends the session", async (reason) => {
    expect(await refused({ status: "refused", reason })).toEqual({ status: "refused", reason });
    expect(storedToken()).toEqual(Option.none());
  });

  test.each([
    { name: "another reason", answer: { status: "refused", reason: "Not now" } },
    { name: "no reason", answer: { status: "refused" } },
    { name: "a reason but no refusal", answer: { status: "recorded", reason: ENDED } },
    { name: "nothing", answer: ABSENT },
    { name: "a text", answer: ENDED },
  ])("with $name keeps it", async ({ answer }) => {
    expect(await refused(answer)).toEqual(answer);
    expect(storedToken()).toEqual(Option.some(current));
  });
});

describe("a renewal", () => {
  test("is asked for by a call a person makes, and never by a poll or a check of the account", async () => {
    jive.answer("linkedDevices:rename", ABSENT);
    jive.answer("accounts:me", ABSENT);
    await rename(current);
    await getSessionAccount(current);
    await settle();
    expect(jive.callsOf("sessions:renew")).toEqual([]);
    await server.mutation(api.linkedDevices.rename, { sessionToken: current, deviceId: "d1", name: "Laptop" });
    await settle();
    expect(jive.callsOf("sessions:renew")).toEqual([{ sessionToken: current }]);
    expect(Option.fromUndefinedOr(keystore.get("jive.session.expiresAt"))).toEqual(Option.some("9"));
  });

  test("the server has no session for ends it, and one that fails doesn't", async () => {
    jive.reply("sessions:renew", () => Reply.Unreachable());
    recordSessionActivity(current);
    await settle();
    expect(storedToken()).toEqual(Option.some(current));
    await rememberSession("another", 5);
    jive.answer("sessions:renew", ABSENT);
    recordSessionActivity("another");
    await settle();
    expect(storedToken()).toEqual(Option.none());
  });
});

test("the account's check answers what the server says, no account included", async () => {
  jive.answer("accounts:me", { username: "amber", createdAt: 7, passkeys: [], sessionExpiresAt: 9 });
  expect(await getSessionAccount(current)).toMatchObject(Option.some({ username: "amber" }));
  jive.answer("accounts:me", ABSENT);
  expect(await getSessionAccount(current)).toEqual(Option.none());
});
