import { beforeEach, expect, test } from "bun:test";
import { api } from "@jive-sh/server-client";
import { Effect, Option } from "effect";
import { formatFailure } from "../problem";
import { ABSENT } from "../testDoubles/absent";
import { playJiveServer, Reply } from "../testDoubles/test/jiveServer";
import { getFirstStep } from "./answerLimits";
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

test("a sign-up is given up as soon as a mutation is, while its challenge still lasts", async () => {
  jive.reply("auth:register", never);
  const core = createCoreEffects({ runMs: 10, actionMs: 60_000 });
  await expect(Effect.runPromise(core.action(api.auth.register, { challenge: "c1", response: {} }))).rejects.toBeInstanceOf(CallUnanswered);
});

test("what may have happened is never said to have failed, and says what to do first", async () => {
  for (const name of ["accounts:me", "auth:signInOptions", "auth:signIn", "auth:register", "feedback:createPost", "sessions:signOut", "sessions:renew"])
    jive.reply(name, never);
  const core = createCoreEffects({ runMs: 10, actionMs: 10 });
  const answer = { challenge: "c1", response: {} };
  const post = { sessionToken, attemptId: "a1", section: "platform", title: "Dark mode", body: "Please" } as const;
  const asked = "Couldn’t do this. Jive’s server didn’t answer in time. Check your internet connection and try again.";
  const maybeDone = "Jive’s server didn’t confirm this in time. It may still have gone through. ";
  expect(await problemOf(Effect.runPromise(core.query(api.accounts.me, { sessionToken })))).toBe(asked);
  expect(await problemOf(Effect.runPromise(core.action(api.auth.signInOptions, {})))).toBe(asked);
  expect(await problemOf(Effect.runPromise(core.mutation(api.sessions.renew, { sessionToken }, QUEUED)))).toBe(asked);
  expect(await problemOf(Effect.runPromise(core.mutation(api.sessions.signOut, { sessionToken }, QUEUED)))).toBe(
    maybeDone + "Check whether it did before you try again.",
  );
  expect(await problemOf(Effect.runPromise(core.action(api.auth.register, answer)))).toBe(
    maybeDone + "Try again now: it won’t make a second account. After five minutes, sign in with the passkey you just made instead.",
  );
  expect(await problemOf(Effect.runPromise(core.action(api.feedback.createPost, post)))).toBe(
    maybeDone + "Try again without changing it: it won’t be posted twice.",
  );
  expect(getFirstStep("feedback:createComment")).toEqual(getFirstStep("feedback:createPost"));
  for (const name of [
    "billing:manageCard",
    "billing:setupCard",
    "dependencies:installAvailability",
    "pendingGitHostConnections:listRepositories",
    "pendingGitHostConnections:listRepositoriesPage",
  ])
    expect(getFirstStep(name)).toEqual(Option.none());
  expect(await problemOf(Effect.runPromise(core.action(api.auth.signIn, answer)))).toBe(
    maybeDone + "Sign in again. If a program was waiting for this sign-in, look there first.",
  );
});

test("a preference that wasn't answered reads apart from one that was refused or couldn't be sent, and is sent again only when asked", async () => {
  jive.reply("accounts:setPreferences", never);
  const core = createCoreEffects({ runMs: 10, actionMs: 10 });
  const save = (theme: "slate" | "paper") => Effect.runPromise(core.mutation(api.accounts.setPreferences, { sessionToken, theme }, { skipQueue: true }));
  expect(await problemOf(save("slate"))).toBe(
    "Jive’s server didn’t confirm this in time. It may still have gone through. If this page doesn’t show your choice, choose it again.",
  );
  await Bun.sleep(50);
  expect(jive.callsOf("accounts:setPreferences")).toEqual([{ sessionToken, theme: "slate" }]);
  jive.reply("accounts:setPreferences", () => Reply.Refuses({ reason: "Not now." }));
  expect(await problemOf(save("slate"))).toBe("Couldn’t do this. Jive’s server couldn’t complete that request. Try again in a moment.");
  jive.reply("accounts:setPreferences", () => Reply.Unreachable());
  expect(await problemOf(save("slate"))).toBe("Couldn’t do this. Couldn’t reach Jive’s server. Check your internet connection and try again.");
  jive.answer("accounts:setPreferences", { theme: "paper" });
  expect(await save("paper")).toEqual({ theme: "paper" });
  expect(jive.callsOf("accounts:setPreferences").map(({ theme }) => theme)).toEqual(["slate", "slate", "slate", "paper"]);
});

test("the error names no session", async () => {
  jive.reply("sessions:signOut", never);
  jive.reply("feedback:createPost", never);
  const core = createCoreEffects({ runMs: 10, actionMs: 10 });
  const secret = { sessionToken: "jive_secret_token" };
  const calls: ReadonlyArray<Promise<unknown>> = [
    Effect.runPromise(core.mutation(api.sessions.signOut, secret, QUEUED)),
    Effect.runPromise(core.action(api.feedback.createPost, { ...secret, attemptId: "a1", section: "platform", title: "Dark mode", body: "Please" })),
  ];
  const failed = await Promise.all(
    calls.map((call) =>
      call.then(
        () => Option.none<unknown>(),
        (cause: unknown) => Option.some(cause),
      ),
    ),
  );
  expect(failed.every(Option.isSome)).toBe(true);
  expect(JSON.stringify(failed)).not.toContain("jive_secret_token");
});
