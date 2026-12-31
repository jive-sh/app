import { afterAll, beforeEach, expect, spyOn, test } from "bun:test";
import { Option, Schema } from "effect";
import "../testDoubles/phone";
import { ABSENT } from "../testDoubles/absent";
import { CallUnanswered, ConvexNetworkError, ConvexRefusal } from "./errors";
import { makeFunctionReference } from "./functions";
import { deriveOrgSessionToken } from "./orgSessionToken";

/** One-time calls to organizations' own servers, each played at `fetch` by its address. */

const { organizationRequests } = await import(".");
const { endSession, rememberSession } = await import("../sessionState");
const { serverUnavailableProblem } = await import("../problem");
const { NoAnswerInTime } = await import("../fetchWithin");

const SESSION = "session-token";
const UNAVAILABLE = serverUnavailableProblem("approvals");
const organizationAt = (name: string, url: string) => ({ name, convexServer: { hosting: "managed" as const, url } });
const northwind = organizationAt("northwind", "https://northwind.convex.cloud/");
const contoso = organizationAt("contoso", "https://contoso.convex.cloud");

const read = makeFunctionReference<"query", { challengeId: string }, unknown>("twoFactor:getChallenge");
const deny = makeFunctionReference<"mutation", { challengeId: string }, unknown>("twoFactor:deny");

const Sent = Schema.fromJsonString(Schema.Struct({ path: Schema.String, args: Schema.Array(Schema.Record(Schema.String, Schema.Unknown)) }));
const played = { sent: new Array<{ readonly address: string; readonly path: string; readonly args: unknown }>(), answer: () => Response.json({}) };
const answering = (value: unknown) => () => Response.json({ status: "success", value, logLines: [] });

const realFetch = globalThis.fetch;
globalThis.fetch = Object.assign(
  async (...[input, ...init]: Parameters<typeof fetch>) => {
    const address = String(input);
    const { path, args } = Schema.decodeUnknownSync(Sent)(await new Request(address, ...init).text());
    played.sent.push({ address, path, args });
    return played.answer();
  },
  { preconnect: () => {} },
);
afterAll(async () => {
  globalThis.fetch = realFetch;
  await endSession(SESSION);
});
beforeEach(async () => {
  played.sent.length = 0;
  await endSession(SESSION);
  await rememberSession(SESSION, Date.now() + 3_600_000);
});

test("each call goes to its own organization's server, with that organization's token and never the account's", async () => {
  played.answer = answering("answer");
  for (const organization of [northwind, contoso]) {
    const server = organizationRequests(organization, UNAVAILABLE);
    expect(await server.query(read, { challengeId: "tfa_1" })).toBe("answer");
    expect(await server.mutation(deny, { challengeId: "tfa_1" })).toBe("answer");
  }
  const argsFor = (organization: string) => [{ challengeId: "tfa_1", sessionToken: deriveOrgSessionToken(SESSION, organization) }];
  expect(played.sent).toEqual([
    { address: "https://northwind.convex.cloud/api/query", path: "twoFactor:getChallenge", args: argsFor("northwind") },
    { address: "https://northwind.convex.cloud/api/mutation", path: "twoFactor:deny", args: argsFor("northwind") },
    { address: "https://contoso.convex.cloud/api/query", path: "twoFactor:getChallenge", args: argsFor("contoso") },
    { address: "https://contoso.convex.cloud/api/mutation", path: "twoFactor:deny", args: argsFor("contoso") },
  ]);
  expect(JSON.stringify(played.sent)).not.toContain(SESSION);
});

test("an action goes the same way, and is given up after 30 seconds as a mutation is", async () => {
  played.answer = answering("done");
  const act = makeFunctionReference<"action", { challengeId: string }, unknown>("twoFactor:approve");
  const timers = spyOn(globalThis, "setTimeout");
  expect(await organizationRequests(northwind, UNAVAILABLE).action(act, { challengeId: "tfa_1" })).toBe("done");
  const delays = timers.mock.calls.map((call) => call.slice(1).map(String));
  timers.mockRestore();
  expect(delays).toContainEqual(["30000"]);
  expect(delays).not.toContainEqual(["300000"]);
  const args = [{ challengeId: "tfa_1", sessionToken: deriveOrgSessionToken(SESSION, "northwind") }];
  expect(played.sent).toEqual([{ address: "https://northwind.convex.cloud/api/action", path: "twoFactor:approve", args }]);
});

test("a query is asked of the server each time", async () => {
  const server = organizationRequests(northwind, UNAVAILABLE);
  played.answer = answering("pending");
  expect(await server.query(read, { challengeId: "tfa_1" })).toBe("pending");
  played.answer = answering("denied");
  expect(await server.query(read, { challengeId: "tfa_1" })).toBe("denied");
  expect(played.sent).toHaveLength(2);
});

test("a server that is out of reach, or refuses, fails the call at once with what it was", async () => {
  const server = organizationRequests(northwind, UNAVAILABLE);
  played.answer = () => {
    throw new TypeError("Network request failed");
  };
  await expect(server.query(read, { challengeId: "tfa_1" })).rejects.toBeInstanceOf(ConvexNetworkError);
  await expect(server.mutation(deny, { challengeId: "tfa_1" })).rejects.toBeInstanceOf(ConvexNetworkError);
  const errorData = { tag: "TwoFactorChallengeExpired", message: "It has expired." };
  played.answer = () => Response.json({ status: "error", errorData, errorMessage: "It has expired.", logLines: [] });
  await expect(server.mutation(deny, { challengeId: "tfa_1" })).rejects.toBeInstanceOf(ConvexRefusal);
});

test("only a change that wasn't answered in time may have happened", async () => {
  const server = organizationRequests(northwind, UNAVAILABLE);
  played.answer = () => {
    throw new NoAnswerInTime();
  };
  const failureOf = (call: Promise<unknown>) =>
    call.then(
      () => Option.none<unknown>(),
      (cause: unknown) => Option.some(cause),
    );
  const mayHaveHappened = (maybeFailure: Option.Option<unknown>) =>
    Option.map(maybeFailure, (failure) => failure instanceof CallUnanswered && Option.isSome(failure.maybeFirstStep));
  expect(mayHaveHappened(await failureOf(server.query(read, { challengeId: "tfa_1" })))).toEqual(Option.some(false));
  expect(mayHaveHappened(await failureOf(server.mutation(deny, { challengeId: "tfa_1" })))).toEqual(Option.some(true));
});

test("signed out, or without a server, nothing is sent", async () => {
  played.answer = answering(ABSENT);
  expect(() => organizationRequests({ name: "bare" }, UNAVAILABLE)).toThrow(UNAVAILABLE.message);
  await endSession(SESSION);
  await expect(organizationRequests(northwind, UNAVAILABLE).query(read, { challengeId: "tfa_1" })).rejects.toThrow();
  expect(played.sent).toEqual([]);
});
