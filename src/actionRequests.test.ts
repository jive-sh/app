import { describe, expect, test } from "bun:test";
import { Option, Result } from "effect";
import {
  explainActionRequestError,
  getNewestRequest,
  getNextChange,
  getStanding,
  isSameRequest,
  learnRequests,
  nameRequester,
  readActionRequest,
  readActionRequests,
  readFoundRequest,
  timeLeftText,
  verificationOf,
  type Standing,
} from "./actionRequests";
import { ConvexError } from "./convex/functions";
import { Problem } from "./problem";
import { ABSENT } from "./testDoubles/absent";

const NOW = Date.UTC(2026, 11, 31, 15, 16);
const MINUTE = 60_000;

/** A request as the server sends it. */
const WIRE = {
  challengeId: "tfa_1",
  challengeNonce: "nonce",
  webAuthnChallenge: "c2lnbi10aGlz",
  argsHash: "hash",
  actor: "agent",
  requestedBy: "workflow:nightly-release",
  actionLabel: "Write source code",
  resourceTypeLabel: "GitHub repository",
  targetLabel: "northwind/storefront",
  changeSummary: "Merge pull request 118 into main",
  status: "pending",
  createdAt: NOW - 2 * MINUTE,
  expiresAt: NOW + 8 * MINUTE,
  serverNow: NOW,
};
/** Received the moment it was sent, by a clock that is right unless a test says otherwise. */
const requestWith = (changes: object = {}, receivedAt = NOW) => Option.getOrThrow(readActionRequest({ answer: { ...WIRE, ...changes }, receivedAt }));

describe("where a request is", () => {
  test.each<{ readonly status: string; readonly more: object; readonly inTime: Standing; readonly afterwards: Standing }>([
    { status: "pending", more: {}, inTime: "waiting", afterwards: "expired" },
    { status: "approved", more: { decidedBy: "a1" }, inTime: "approved", afterwards: "lapsed" },
    { status: "consumed", more: { decidedBy: "a1", consumedAt: NOW }, inTime: "used", afterwards: "used" },
    { status: "denied", more: { decidedBy: "a1" }, inTime: "denied", afterwards: "denied" },
    { status: "expired", more: {}, inTime: "expired", afterwards: "expired" },
    { status: "expired", more: { decidedBy: "a1" }, inTime: "lapsed", afterwards: "lapsed" },
  ])("$status is $inTime, and $afterwards once its time is up", ({ status, more, inTime, afterwards }) => {
    const request = requestWith({ status, ...more });
    expect(getStanding({ request, now: request.endsAt - 1 })).toBe(inTime);
    expect(getStanding({ request, now: request.endsAt })).toBe(afterwards);
  });

  test.each([
    { name: "right", off: 0 },
    { name: "an hour ahead", off: 60 * MINUTE },
    { name: "an hour behind", off: -60 * MINUTE },
  ])("lasts as long as the server says on a clock that is $name", ({ off }) => {
    const receivedAt = NOW + off;
    const request = requestWith({}, receivedAt);
    expect(timeLeftText({ endsAt: request.endsAt, now: receivedAt })).toBe("8 minutes left");
    expect(getStanding({ request, now: receivedAt + 8 * MINUTE - 1 })).toBe("waiting");
    expect(getStanding({ request, now: receivedAt + 8 * MINUTE })).toBe("expired");
    expect(request.expiresAt).toBe(WIRE.expiresAt);
  });
});

describe("the time left", () => {
  test.each([
    { left: 8 * MINUTE + 1, says: "8 minutes left", readsDifferentlyIn: 2 },
    { left: 8 * MINUTE, says: "8 minutes left", readsDifferentlyIn: 1 },
    { left: MINUTE, says: "1 minute left", readsDifferentlyIn: 1 },
    { left: MINUTE - 1, says: "less than a minute left", readsDifferentlyIn: MINUTE - 1 },
    { left: 1, says: "less than a minute left", readsDifferentlyIn: 1 },
  ])("with $left ms is $says", ({ left, says, readsDifferentlyIn }) => {
    expect(timeLeftText({ endsAt: NOW + left, now: NOW })).toBe(says);
    expect(getNextChange({ ends: [NOW + left], now: NOW })).toEqual(Option.some(NOW + readsDifferentlyIn));
  });

  test("is looked at again for the first of several, and never for one that ran out", () => {
    expect(getNextChange({ ends: [NOW + 5 * MINUTE + 50, NOW + 40, NOW - 1], now: NOW })).toEqual(Option.some(NOW + 40));
    // "5 minutes left" becomes "4 minutes left" before the other one runs out.
    expect(getNextChange({ ends: [NOW + 5 * MINUTE + 9, NOW + 40], now: NOW })).toEqual(Option.some(NOW + 10));
    expect(getNextChange({ ends: [NOW, NOW - 1], now: NOW })).toEqual(Option.none());
    expect(getNextChange({ ends: [], now: NOW })).toEqual(Option.none());
  });
});

test("a request is the same only while everything it says and signs is", () => {
  expect(isSameRequest(requestWith(), requestWith())).toBe(true);
  // The server answers with its time each time it is asked.
  expect(isSameRequest(requestWith(), requestWith({ serverNow: NOW + 900 }, NOW + 1_000))).toBe(true);
  for (const change of [{ webAuthnChallenge: "b3RoZXI" }, { changeSummary: "Delete main" }, { targetLabel: "northwind/handbook" }, { step: "deploy" }]) {
    expect(isSameRequest(requestWith(), requestWith(change))).toBe(false);
  }
});

describe("the newest of the live request and what the page heard", () => {
  const live = requestWith();
  const approved = requestWith({ status: "approved", decidedBy: "a1" });

  test("is the live one when nothing was heard", () => {
    expect(getNewestRequest({ live, maybeHeard: Option.none() })).toBe(live);
  });
  test("is what was heard until the live one changes", () => {
    const fresh = requestWith({ changeSummary: "Merge pull request 119 into main" });
    const maybeHeard = Option.some({ request: fresh, over: live });
    expect(getNewestRequest({ live, maybeHeard })).toBe(fresh);
    const next = requestWith({ changeSummary: "Merge pull request 120 into main" });
    expect(getNewestRequest({ live: next, maybeHeard })).toBe(next);
  });
  test("is never a pending copy from before a decision", () => {
    const maybeHeard = Option.some({ request: approved, over: live });
    expect(getNewestRequest({ live: requestWith(), maybeHeard })).toBe(approved);
    const used = requestWith({ status: "consumed", decidedBy: "a1", consumedAt: NOW });
    expect(getNewestRequest({ live: used, maybeHeard })).toBe(used);
  });
});

test("what is known keeps the last answer of an organization that gives none, and drops one that is gone", () => {
  const [first, second] = [requestWith({ challengeId: "tfa_1" }), requestWith({ challengeId: "tfa_2" })];
  const known = new Map([
    ["northwind", [first]],
    ["contoso", [first]],
    ["left", [first]],
  ]);
  const heard = { organizations: ["northwind", "contoso", "silent"], answered: new Map([["northwind", [second]]]) };
  expect([...learnRequests({ known, heard })]).toEqual([
    ["northwind", [second]],
    ["contoso", [first]],
  ]);
});

describe("what a server answers", () => {
  test("is read, with the fields it leaves out as none", () => {
    const [request = requestWith()] = Result.getOrThrow(readActionRequests({ answer: [{ ...WIRE, step: "publish" }], receivedAt: NOW }));
    expect(request.maybeStep).toEqual(Option.some("publish"));
    expect(request.maybeDeviceId).toEqual(Option.none());
    expect(Result.getOrThrow(readFoundRequest({ answer: { status: "found", challenge: WIRE }, receivedAt: NOW }))).toEqual(Option.some(requestWith()));
    expect(Result.getOrThrow(readFoundRequest({ answer: { status: "missing" }, receivedAt: NOW }))).toEqual(Option.none());
  });

  test("without the server's time, as before 0.101.1, says to update it", () => {
    const { serverNow: _, ...old } = WIRE;
    const outdated = Result.fail(
      new Problem({
        why: "This organization’s server is too old for approvals.",
        recoveryAction: "Ask an organization owner to update it to version 0.101.1 or newer.",
      }),
    );
    expect(readActionRequests({ answer: [old], receivedAt: NOW })).toEqual(outdated);
    expect(readFoundRequest({ answer: { status: "found", challenge: old }, receivedAt: NOW })).toEqual(outdated);
  });
});

test.each([
  { tag: "TwoFactorAccessRefused", message: "Only a member of this organization may access 2FA challenges.", why: /doesn’t accept your session/ },
  { tag: "TwoFactorAccessRefused", message: "You do not have authority to approve this 2FA challenge.", why: /isn’t allowed to decide it/ },
  { tag: "TwoFactorChallengeNotFound", message: `2FA challenge "tfa_1" was not found.`, why: /no longer has it/ },
  { tag: "TwoFactorChallengeNotPending", message: `2FA challenge "tfa_1" is already denied.`, why: /already decided it/ },
  { tag: "TwoFactorChallengeExpired", message: `2FA challenge "tfa_1" has expired.`, why: /expired before your answer/ },
  {
    tag: "TwoFactorVerificationFailed",
    message: "The supplied passkey credential is not registered to the approving account.",
    why: /doesn’t know that passkey as yours/,
  },
  { tag: "TwoFactorVerificationFailed", message: "WebAuthn challenge mismatch.", why: /couldn’t verify your passkey’s answer/ },
])("the refusal $message is said in plain words", ({ tag, message, why }) => {
  const explained = explainActionRequestError(new ConvexError({ tag, message }));
  expect(explained).toBeInstanceOf(Problem);
  expect(explained.message).toMatch(why);
  expect(explained.message).not.toMatch(/2FA|WebAuthn|tfa_/);
});

test("an error that isn't one of these refusals is left as it is", () => {
  const error = new TypeError("Network request failed");
  expect(explainActionRequestError(error)).toBe(error);
});

describe("whoever asked", () => {
  const members = [
    { maybeAccountId: Option.some("a1"), username: "amber-river-stone", you: true },
    { maybeAccountId: Option.some("a2"), username: "robin-example", you: false },
  ];
  test.each([
    { changes: { workflow: "nightly" }, named: { maybeName: Option.some("nightly"), isYou: false } },
    { changes: {}, named: { maybeName: Option.some("nightly-release"), isYou: false } },
    { changes: { actor: "human", requestedBy: "account:a1" }, named: { maybeName: Option.some("amber-river-stone"), isYou: true } },
    { changes: { actor: "human", requestedBy: "account:a2" }, named: { maybeName: Option.some("robin-example"), isYou: false } },
    { changes: { actor: "human", requestedBy: "account:gone" }, named: { maybeName: Option.none<string>(), isYou: false } },
  ])("of $changes is named without its id", ({ changes, named }) => {
    expect(nameRequester({ request: requestWith(changes), members })).toEqual(named);
  });
});

test("a passkey's answer is sent with the fields the server takes and no others", () => {
  const response = { clientDataJSON: "Y2xpZW50", authenticatorData: "YXV0aA", signature: "c2ln" };
  const answer = { id: "one", rawId: "one", type: "public-key", authenticatorAttachment: "platform", clientExtensionResults: {} };
  const assertion = { id: "one", rawId: "one", type: "public-key" as const, response };
  expect(verificationOf({ ...answer, response: { ...response, userHandle: ABSENT } })).toEqual({ method: "passkey", assertion });
  const { rawId: _, ...withoutRawId } = assertion;
  expect(verificationOf({ ...answer, rawId: ABSENT, response })).toEqual({ method: "passkey", assertion: withoutRawId });
  expect(verificationOf({ ...answer, response: { ...response, userHandle: "dXNlcg" } })).toEqual({
    method: "passkey",
    assertion: { ...assertion, response: { ...response, userHandle: "dXNlcg" } },
  });
});
