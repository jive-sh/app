import { afterEach, expect, test } from "bun:test";
import { Effect, Fiber, Stream } from "effect";
import { AccessTokenRefused, AccessTokenUnreachable, ConnectionLost, NoSession } from "../errors";
import { makeFunctionReference } from "../functions";
import { readOnce, type Answer } from "../liveServer";
import { makeSignedInServer } from "./signedInServer";

/** Convex's real client against a small sync server, which writes down each message and whether its token was valid. */

const read = makeFunctionReference<"query", Record<string, never>, string>("workflowView:list");
const write = makeFunctionReference<"mutation", Record<string, never>, string>("workflowView:setWorkflowPause");
const act = makeFunctionReference<"action", Record<string, never>, string>("dependencies:add");

const realNow = Date.now;
let clock = 0;
const opened: Array<() => void> = [];
afterEach(() => {
  Date.now = realNow;
  clock = 0;
  for (const close of opened.splice(0)) close();
});
/** Moves the clock on without running any timer, as a suspended app sees it. */
const suspend = (milliseconds: number) => {
  clock += milliseconds;
  Date.now = () => realNow() + clock;
};

const tokenLasting = (seconds: number, number: number) => {
  const iat = Date.now() / 1000;
  const claims = Buffer.from(JSON.stringify({ iat, exp: iat + seconds, number })).toString("base64url");
  return { token: `eyJhbGciOiJub25lIn0.${claims}.`, expiresAt: (iat + seconds) * 1000 };
};
const isExpired = (token: string) => JSON.parse(Buffer.from(token.split(".")[1]!, "base64url").toString()).exp * 1000 <= Date.now();

interface Session {
  counter: number;
  token: string;
  version: { querySet: number; identity: number; ts: string };
}
const timestamp = (value: number) => Buffer.from(new BigUint64Array([BigInt(value)]).buffer).toString("base64");

function startServer() {
  const state = { connections: 0, messages: [] as string[], untrusted: [] as string[], holdsCalls: false, rejectsTokens: false };
  const sockets = new Set<Bun.ServerWebSocket<Session>>();
  const server = Bun.serve<Session>({
    port: 0,
    hostname: "127.0.0.1",
    fetch(request, self) {
      state.connections++;
      return self.upgrade(request, { data: { counter: 0, token: "", version: { querySet: 0, identity: 0, ts: timestamp(0) } } }) ? undefined : new Response("", { status: 404 });
    },
    websocket: {
      open: (socket) => { sockets.add(socket); },
      close: (socket) => { sockets.delete(socket); },
      message(socket, raw) {
        const packet = JSON.parse(String(raw));
        const session = socket.data;
        const send = (value: object) => { socket.send(JSON.stringify(value)); };
        const transition = (change: object, modifications: ReadonlyArray<object>) => {
          const startVersion = session.version;
          session.version = { ...startVersion, ...change, ts: timestamp(++session.counter) };
          send({ type: "Transition", startVersion, endVersion: session.version, modifications });
        };
        if (packet.type === "Authenticate") session.token = packet.value ?? "";
        state.messages.push(packet.type);
        if (packet.type !== "Connect" && (session.token === "" || isExpired(session.token))) state.untrusted.push(packet.type);
        if (packet.type === "Authenticate") {
          if (state.rejectsTokens) return send({ type: "AuthError", error: "No auth provider", baseVersion: packet.baseVersion, authUpdateAttempted: true });
          return transition({ identity: packet.baseVersion + 1 }, []);
        }
        if (packet.type === "ModifyQuerySet") {
          return transition({ querySet: packet.newVersion }, packet.modifications.map(({ type, queryId }: { type: string; queryId: number }) => type === "Remove"
            ? { type: "QueryRemoved", queryId } : { type: "QueryUpdated", queryId, value: "answer", journal: null, logLines: [] }));
        }
        if (state.holdsCalls) return;
        if (packet.type === "Mutation") {
          send({ type: "MutationResponse", requestId: packet.requestId, success: true, result: "written", ts: timestamp(session.counter + 1), logLines: [] });
          return transition({}, []);
        }
        if (packet.type === "Action") return send({ type: "ActionResponse", requestId: packet.requestId, success: true, result: "done", logLines: [] });
      },
    },
  });
  opened.push(() => { void server.stop(true); });
  /** Turns down the token it holds, as a server does whose clock is ahead. Convex then pauses until it has another. */
  const turnDownToken = () => {
    for (const socket of sockets) socket.send(JSON.stringify({ type: "AuthError", error: "Token expired", baseVersion: socket.data.version.identity - 1, authUpdateAttempted: false }));
  };
  return { state, url: `http://127.0.0.1:${server.port}`, turnDownToken, drop: () => { for (const socket of [...sockets]) socket.terminate(); } };
}

type Core = "grants" | "unreachable" | "refuses" | "signedOut" | "breaks";
function signIn(url: string, seconds = 600) {
  const core = { says: "grants" as Core, asked: 0, refusals: 0 };
  const server = Effect.runSync(makeSignedInServer({
    name: "organization:fixture",
    url,
    *requestToken() {
      core.asked++;
      if (core.says === "unreachable") return yield* Effect.fail(new AccessTokenUnreachable({ cause: new Error("Failed to fetch") }));
      if (core.says === "signedOut") return yield* Effect.fail(new NoSession());
      if (core.says === "breaks") return yield* Effect.die(new Error("The keystore can't be read"));
      if (core.says === "refuses") return yield* Effect.fail(new AccessTokenRefused({ cause: "Not a member" }));
      return tokenLasting(seconds, core.asked);
    },
    *refused() { core.refusals++; },
  }));
  opened.push(() => { Effect.runFork(Effect.gen(() => server.close())); });
  const heard: Answer[] = [];
  const follow = () => {
    const following = Effect.runFork(Stream.runForEach(server.answers({ query: read, args: {} }), (answer) => Effect.sync(() => { heard.push(answer); })));
    opened.push(() => { Effect.runFork(Fiber.interrupt(following)); });
  };
  return {
    core, heard, follow,
    mutate: () => Effect.runPromise(Effect.gen(() => server.mutation(write, {}))),
    readOnce: () => Effect.runPromise(readOnce(server, { query: read, args: {} })),
    act: () => Effect.runPromise(Effect.gen(() => server.action(act, {}))),
    answers: () => heard.filter(({ _tag }) => _tag === "Answered").length,
  };
}

const until = async (holds: () => boolean, milliseconds = 8_000) => {
  const by = realNow() + milliseconds;
  while (!holds()) {
    if (realNow() > by) throw new Error("It never happened: " + holds.toString());
    await Bun.sleep(10);
  }
};

test("queries, mutations and actions share one connection, opened with a token", async () => {
  const { state, url } = startServer();
  const app = signIn(url);
  app.follow();
  await until(() => app.answers() === 1);
  expect(await app.mutate()).toBe("written");
  expect(await app.act()).toBe("done");
  expect(app.core.asked).toBe(1);
  expect(state).toMatchObject({ connections: 1, untrusted: [] });
});

test("no connection opens until @jive-sh/server gives a token", async () => {
  const { state, url } = startServer();
  const app = signIn(url);
  app.core.says = "unreachable";
  app.follow();
  await until(() => app.heard.some(({ _tag }) => _tag === "Unavailable"));
  await expect(app.mutate()).rejects.toBeInstanceOf(AccessTokenUnreachable);
  expect(state.connections).toBe(0);
  app.core.says = "grants";
  await until(() => app.answers() === 1);
  expect(state).toMatchObject({ connections: 1, untrusted: [] });
});

test("a mutation and an action after a suspension that kept the connection wait for a new token", async () => {
  const { state, url } = startServer();
  const app = signIn(url);
  app.follow();
  await until(() => app.answers() === 1);
  suspend(11 * 60_000);
  expect(await app.mutate()).toBe("written");
  suspend(11 * 60_000);
  expect(await app.act()).toBe("done");
  expect(state).toMatchObject({ connections: 3, untrusted: [] });
});

test("a connection that opens again by itself after a suspension sends nothing until it has a new token", async () => {
  const { state, url, drop } = startServer();
  const app = signIn(url);
  app.follow();
  await until(() => app.answers() === 1);
  drop();
  suspend(11 * 60_000);
  await until(() => app.answers() === 2);
  expect(app.core.asked).toBe(2);
  expect(state.untrusted).toEqual([]);
});

test("a one-time read needs a valid token like everything else, and leaves nothing followed", async () => {
  const { state, url } = startServer();
  const app = signIn(url);
  /** What was sent while the token was good arrives before the clock moves on. */
  const arrived = () => until(() => state.messages.filter((type) => type === "ModifyQuerySet").length % 2 === 0);
  expect(await app.readOnce()).toBe("answer");
  await arrived();
  suspend(11 * 60_000);
  expect(await app.readOnce()).toBe("answer");
  await arrived();
  app.core.says = "unreachable";
  suspend(11 * 60_000);
  await expect(app.readOnce()).rejects.toBeInstanceOf(AccessTokenUnreachable);
  expect(state.untrusted).toEqual([]);
});

test("a token is renewed on the open connection before it runs out", async () => {
  const { state, url } = startServer();
  const app = signIn(url, 32);
  app.follow();
  await until(() => app.answers() === 1);
  await until(() => state.messages.filter((type) => type === "Authenticate").length === 2);
  expect(state).toMatchObject({ connections: 1, untrusted: [] });
}, 15_000);

test("a token that has already run out counts as none, and isn't asked for without a pause", async () => {
  const { state, url } = startServer();
  const app = signIn(url, 5);
  app.follow();
  await until(() => app.heard.some(({ _tag }) => _tag === "Unavailable"));
  await Bun.sleep(300);
  expect(state.connections).toBe(0);
  expect(app.core.asked).toBe(1);
});

test("a refusal closes the connection and says nothing to the server", async () => {
  const { state, url } = startServer();
  const app = signIn(url);
  app.follow();
  await until(() => app.answers() === 1);
  const sent = state.messages.length;
  app.core.says = "refuses";
  suspend(11 * 60_000);
  await expect(app.mutate()).rejects.toBeInstanceOf(AccessTokenRefused);
  await until(() => app.heard.at(-1)?._tag === "Failed");
  expect(app.core.refusals).toBeGreaterThan(0);
  expect(state.messages.length).toBe(sent);
  expect(state.untrusted).toEqual([]);
});

test("a server that doesn't accept its token yet is tried again, and never as signed out", async () => {
  const { state, url } = startServer();
  state.rejectsTokens = true;
  const app = signIn(url);
  app.follow();
  await until(() => app.heard.some(({ _tag }) => _tag === "Unavailable"));
  expect(app.core.refusals).toBe(0);
  state.rejectsTokens = false;
  await until(() => app.answers() === 1, 15_000);
  expect(state.untrusted).toEqual([]);
}, 25_000);

test("a call the server never answered before the token ran out fails instead of waiting for ever", async () => {
  const { state, url } = startServer();
  state.holdsCalls = true;
  const app = signIn(url);
  const calling = app.mutate();
  await until(() => state.messages.includes("Mutation"));
  suspend(11 * 60_000);
  const next = app.act();
  await expect(calling).rejects.toBeInstanceOf(ConnectionLost);
  state.holdsCalls = false;
  void next.catch(() => {});
});

/** The two ways Convex asks for another token: before the one it holds runs out, and when a server turns it down. */
const renewals = [
  { when: "its time comes", ask: async () => {} },
  { when: "the server turns the token down", ask: async (server: ReturnType<typeof startServer>) => { server.turnDownToken(); } },
];

test.each(["unreachable", "breaks"] as const)("a first token that is %s for now connects by itself once there is one", async (failure) => {
  const { state, url } = startServer();
  const app = signIn(url);
  app.core.says = failure;
  app.follow();
  await until(() => app.heard.some(({ _tag }) => _tag === "Unavailable"));
  expect(state.connections).toBe(0);
  app.core.says = "grants";
  await until(() => app.answers() === 1);
  expect(await app.mutate()).toBe("written");
  expect(state.untrusted).toEqual([]);
});

test.each(["refuses", "signedOut"] as const)("a first token that core %s opens nothing, and the next sign-in connects", async (denial) => {
  const { state, url } = startServer();
  const app = signIn(url);
  app.core.says = denial;
  app.follow();
  await until(() => app.heard.at(-1)?._tag === "Failed");
  await expect(app.act()).rejects.toBeInstanceOf(denial === "refuses" ? AccessTokenRefused : NoSession);
  expect(state.connections).toBe(0);
  app.core.says = "grants";
  expect(await app.act()).toBe("done");
  await until(() => app.answers() === 1);
  expect(state).toMatchObject({ connections: 1, untrusted: [] });
});

for (const { when, ask } of renewals) {
  test.each(["unreachable", "breaks"] as const)("when " + when + " and core is %s, the next token connects by itself", async (failure) => {
    const server = startServer();
    const app = signIn(server.url, 32);
    app.follow();
    await until(() => app.answers() === 1);
    app.core.says = failure;
    const asked = app.core.asked;
    await ask(server);
    await until(() => app.core.asked > asked + 1);
    app.core.says = "grants";
    await until(() => server.state.messages.filter((type) => type === "Authenticate").length >= 2);
    expect(await app.mutate()).toBe("written");
    expect(app.heard.some(({ _tag }) => _tag === "Failed")).toBe(false);
    expect(server.state.untrusted).toEqual([]);
  }, 20_000);

  test.each(["refuses", "signedOut"] as const)("when " + when + " and core %s, the connection closes, and the next sign-in connects", async (denial) => {
    const server = startServer();
    const app = signIn(server.url, 32);
    app.follow();
    await until(() => app.answers() === 1);
    app.core.says = denial;
    await ask(server);
    await until(() => app.heard.at(-1)?._tag === "Failed");
    const sent = server.state.messages.length;
    await Bun.sleep(300);
    expect(server.state.messages.length).toBe(sent);
    app.core.says = "grants";
    expect(await app.mutate()).toBe("written");
    await until(() => app.answers() === 2);
    expect(server.state).toMatchObject({ connections: 2, untrusted: [] });
  }, 20_000);
}
