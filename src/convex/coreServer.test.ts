import { beforeEach, expect, test } from "bun:test";
import { api } from "@jive-sh/server-client";
import { Effect, Option } from "effect";
import { formatFailure } from "../problem";
import { ABSENT } from "../testDoubles/absent";
import { playJiveServer, Reply } from "../testDoubles/jiveServer";
import { CallUnanswered } from "./errors";

/** One-time calls to Jive's server that get no answer. */

const jive = playJiveServer();
const { createCoreEffects } = await import("./coreServer");

const sessionToken = "first";
const never = () => new Promise<Reply>(() => {});
const QUEUED = { skipQueue: false };
beforeEach(() => {
  jive.reset();
});

/** What a page says once the call has failed, and nothing when it is answered. */
const problemOf = (call: Promise<unknown>) =>
  call.then(
    () => "",
    (cause: unknown) => formatFailure(cause, "Couldn’t do this."),
  );

test("a mutation without an answer fails, and the one queued behind it is made", async () => {
  jive.reply("linkedDevices:rename", never);
  jive.answer("linkedDevices:untrust", ABSENT);
  const core = createCoreEffects({ runMs: 30, actionMs: 30 });
  const unanswered = Effect.runPromise(core.mutation(api.linkedDevices.rename, { sessionToken, deviceId: "d1", name: "Desk" }, QUEUED));
  const behind = Effect.runPromise(core.mutation(api.linkedDevices.untrust, { sessionToken, deviceId: "d1" }, QUEUED));
  await expect(unanswered).rejects.toBeInstanceOf(CallUnanswered);
  expect(Option.fromNullOr(await behind)).toEqual(Option.none());
  expect(jive.calls.map(({ name }) => name)).toEqual(["linkedDevices:rename", "linkedDevices:untrust"]);
});

test("an action has a limit of its own, and so have a query and a mutation", async () => {
  const options = { options: { challenge: "c1" } };
  jive.reply("auth:signInOptions", async () => {
    await Bun.sleep(60);
    return Reply.Answers({ value: options });
  });
  jive.reply("accounts:me", never);
  const core = createCoreEffects({ runMs: 10, actionMs: 4_000 });
  expect(await Effect.runPromise(core.action(api.auth.signInOptions, {}))).toEqual(options);
  await expect(Effect.runPromise(core.query(api.accounts.me, { sessionToken }))).rejects.toBeInstanceOf(CallUnanswered);
});

test("what may have happened is never said to have failed, and says what to do first", async () => {
  for (const name of ["accounts:me", "auth:signInOptions", "auth:signIn", "auth:register", "sessions:signOut", "sessions:renew"]) jive.reply(name, never);
  const core = createCoreEffects({ runMs: 10, actionMs: 10 });
  const answer = { challenge: "c1", response: {} };
  const asked = "Couldn’t do this. Jive’s server didn’t answer in time. Check your internet connection and try again.";
  const maybeDone = "Jive’s server didn’t confirm this in time. It may still have gone through. ";
  expect(await problemOf(Effect.runPromise(core.query(api.accounts.me, { sessionToken })))).toBe(asked);
  expect(await problemOf(Effect.runPromise(core.action(api.auth.signInOptions, {})))).toBe(asked);
  expect(await problemOf(Effect.runPromise(core.mutation(api.sessions.renew, { sessionToken }, QUEUED)))).toBe(asked);
  expect(await problemOf(Effect.runPromise(core.mutation(api.sessions.signOut, { sessionToken }, QUEUED)))).toBe(
    maybeDone + "Check whether it did before you try again.",
  );
  expect(await problemOf(Effect.runPromise(core.action(api.auth.register, answer)))).toBe(
    maybeDone + "Sign in before you create another account. If this one was created, its passkey opens it.",
  );
  expect(await problemOf(Effect.runPromise(core.action(api.auth.signIn, answer)))).toBe(
    maybeDone + "Sign in again. If a program was waiting for this sign-in, look there first.",
  );
});

test("the error names no session", async () => {
  jive.reply("sessions:signOut", never);
  const core = createCoreEffects({ runMs: 10, actionMs: 10 });
  const maybeFailed = await Effect.runPromise(core.mutation(api.sessions.signOut, { sessionToken: "jive_secret_token" }, QUEUED)).then(
    () => Option.none<unknown>(),
    (cause: unknown) => Option.some(cause),
  );
  expect(Option.isSome(maybeFailed)).toBe(true);
  expect(JSON.stringify(maybeFailed)).not.toContain("jive_secret_token");
});
