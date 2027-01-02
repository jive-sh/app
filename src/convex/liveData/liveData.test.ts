import { expect, test } from "bun:test";
import { Duration, Effect, Layer, ManagedRuntime, Option, pipe, Queue, Schema, Stream } from "effect";
import { KeyValueStore, KeyValueStoreError, makeStringOnly } from "effect/persistence/KeyValueStore";
import { ConvexNetworkError, ConvexRefusal, ConvexServerFault } from "../errors";
import { ConvexError, makeFunctionReference } from "../functions";
import { LiveRead } from "../liveRead";
import { Answer, type LiveServer } from "../liveServer";
import { storedText } from "./deviceStore/storedText";
import { LiveDataLive } from "./impl";
import { AnswerListener, LiveData, SubscriptionLinger } from "./interface";
import { SavedCopiesLive } from "./savedCopies/impl";

const TOKEN = "session-token";
const query = makeFunctionReference<"query">("workflowView:list");
const alice = { username: "alice", createdAt: 1 },
  bob = { username: "bob", createdAt: 1 };

const settle = () => Bun.sleep(5);

/** A server whose answers a test gives by hand, and how many times its queries are followed now. */
function fakeServer(name = "organization:one") {
  const queues = new Set<{ readonly give: (answer: Answer) => void }>();
  const server: LiveServer = {
    name,
    answers: () =>
      Stream.callback((queue) =>
        Effect.acquireRelease(
          Effect.sync(() => {
            const follower = {
              give: (answer: Answer) => {
                Queue.offerUnsafe(queue, answer);
              },
            };
            queues.add(follower);
            return follower;
          }),
          (follower) =>
            Effect.sync(() => {
              queues.delete(follower);
            }),
        ),
      ),
  };
  const give = async (answer: Answer) => {
    for (const follower of queues) follower.give(answer);
    await settle();
  };
  return { server, following: () => queues.size, give, answer: (data: unknown) => give(Answer.Answered({ data })) };
}

/** One launch of the app. Launches that share `saved` are the same device, whose `disk` refuses so many more deletions. */
function launch(saved = new Map<string, string>(), { full = false, disk = { refusals: 0 } } = {}) {
  const errors: string[] = [],
    heard: Array<{ server: string; query: string; data: unknown }> = [];
  const deleting = (deletion: () => void) =>
    Effect.gen(function* () {
      if (disk.refusals === 0) return deletion();
      disk.refusals--;
      return yield* Effect.fail(new KeyValueStoreError({ method: "remove", message: "Busy" }));
    });
  const device = Layer.succeed(
    KeyValueStore,
    makeStringOnly({
      get: (key) => Effect.suspend(() => storedText(Option.fromUndefinedOr(saved.get(key)))),
      set: (key, value) =>
        full
          ? Effect.fail(new KeyValueStoreError({ method: "set", message: "Full" }))
          : Effect.sync(() => {
              saved.set(key, value);
            }),
      remove: (key) =>
        deleting(() => {
          saved.delete(key);
        }),
      clear: deleting(() => {
        saved.clear();
      }),
      size: Effect.sync(() => saved.size),
      keys: Effect.sync(() => [...saved.keys()]),
    }),
  );
  const runtime = ManagedRuntime.make(
    pipe(
      LiveDataLive,
      Layer.provide(Layer.provide(SavedCopiesLive, device)),
      Layer.provide(
        Layer.succeed(AnswerListener, {
          *answered(answer) {
            heard.push(answer);
          },
          *failed({ error }) {
            errors.push(error.message);
          },
        }),
      ),
      Layer.provide(Layer.succeed(SubscriptionLinger, Duration.millis(600))),
    ),
  );
  const live = runtime.runSync(
    Effect.gen(function* () {
      return yield* LiveData;
    }),
  );
  const run = <A>(generator: () => Effect.fn.Return<A>) => Effect.runSync(Effect.gen(generator));
  const ask = (server: LiveServer, args: Record<string, unknown>, cache: boolean) =>
    run(() => live.query({ server, query, args: { sessionToken: TOKEN, ...args }, cache }));
  const read = (server: LiveServer, args: Record<string, unknown> = {}) => ask(server, args, true);
  const readUncached = (server: LiveServer) => ask(server, {}, false);
  const readOnce = (server: LiveServer, args: Record<string, unknown> = {}) =>
    run(() => live.readOnce({ server, query, args: { sessionToken: TOKEN, ...args }, cache: true }));
  return { live, run, read, readUncached, readOnce, saved, errors, heard, signIn: (owner = alice) => run(() => live.openSession({ token: TOKEN, owner })) };
}

test("a query is followed once for every component that reads it, and each answer replaces the last", async () => {
  const { server, following, answer } = fakeServer();
  const app = launch();
  const [first, second] = [app.read(server), app.read(server)];
  expect(second).toBe(first);
  let changes = 0;
  const stops = [
    first.subscribe(() => {
      changes++;
    }),
    second.subscribe(() => {}),
  ];
  await settle();
  expect(following()).toBe(1);
  expect(first.read()).toEqual(LiveRead.Loading());
  await answer(["one"]);
  await answer(["two"]);
  expect(first.read()).toEqual(LiveRead.Live({ data: ["two"] }));
  expect(changes).toBe(2);
  for (const stop of stops) stop();
});

test("the same answer from a new connection changes nothing a component holds", async () => {
  const { server, give, answer } = fakeServer();
  const query = launch().read(server);
  query.subscribe(() => {});
  await answer({ rows: ["one"] });
  const shown = query.read();
  await answer({ rows: ["one"] });
  expect(query.read()).toBe(shown);
  await give(Answer.Interrupted());
  const saved = query.read();
  expect(saved._tag).toBe("Saved");
  await answer({ rows: ["one"] });
  const live = query.read();
  if (shown._tag !== "Live" || saved._tag !== "Saved" || live._tag !== "Live") throw new Error("Not the reads expected");
  expect(saved.data).toBe(shown.data);
  expect(live.data).toBe(shown.data);
});

test("the copy stays when the last component leaves, and the subscription ends a while later", async () => {
  const { server, following, answer } = fakeServer();
  const app = launch();
  const stop = app.read(server).subscribe(() => {});
  await answer("kept");
  stop();
  await Bun.sleep(100);
  expect(following()).toBe(1);
  const by = Date.now() + 8_000;
  while (following() > 0 && Date.now() < by) await Bun.sleep(20);
  expect(following()).toBe(0);
  expect(app.read(server).read()).toEqual(LiveRead.Saved({ data: "kept" }));
}, 15_000);

test("an uncached query keeps nothing and saves nothing", async () => {
  const { server, following, answer } = fakeServer();
  const app = launch();
  app.signIn();
  const query = app.readUncached(server);
  const stop = query.subscribe(() => {});
  await answer("secret");
  expect(query.read()).toEqual(LiveRead.Live({ data: "secret" }));
  stop();
  await settle();
  expect(following()).toBe(0);
  expect(app.readUncached(server).read()).toEqual(LiveRead.Loading());
  expect([...app.saved].join()).not.toContain("secret");
});

test("the next launch shows the saved answer, and nothing saved holds the session token", async () => {
  const { server, answer } = fakeServer();
  const first = launch();
  first.signIn();
  first.read(server, { workflow: "a" }).subscribe(() => {});
  await answer("saved");
  expect([...first.saved].join()).not.toContain(TOKEN);
  expect([...first.saved].join()).not.toContain("sessionToken");

  const second = launch(first.saved);
  expect(second.run(() => second.live.resumeSession({ token: "another-token" }))).toEqual(Option.some(alice));
  expect(second.read(server, { workflow: "a" }).read()).toEqual(LiveRead.Saved({ data: "saved" }));
  expect(second.read(server, { workflow: "b" }).read()).toEqual(LiveRead.Loading());
  expect(second.read(fakeServer("organization:two").server, { workflow: "a" }).read()).toEqual(LiveRead.Loading());
});

test("a saved answer is never read for another account, or before one is known", async () => {
  const { server, answer } = fakeServer();
  const first = launch();
  first.signIn();
  first.read(server).subscribe(() => {});
  await answer("alice's");
  expect(launch(new Map(first.saved)).read(server).read()).toEqual(LiveRead.Loading());
  const second = launch(first.saved);
  second.signIn(bob);
  expect(second.read(server).read()).toEqual(LiveRead.Loading());
  expect([...second.saved].join()).not.toContain("alice");
});

test("a saved answer of another shape is deleted, never shown", async () => {
  const { server, answer } = fakeServer();
  const first = launch();
  first.signIn();
  first.read(server).subscribe(() => {});
  await answer("old");
  for (const [key, value] of first.saved) first.saved.set(key, value.replace(/"shape":"\w+"/, '"shape":"earlier"'));
  const second = launch(first.saved);
  second.signIn();
  expect(second.read(server).read()).toEqual(LiveRead.Loading());
  expect([...first.saved].join()).not.toContain("old");
});

test("a server that can't be used keeps the copy, and an error it answers deletes it", async () => {
  const { server, give, answer } = fakeServer();
  const app = launch();
  app.signIn();
  const query = app.read(server);
  const stop = query.subscribe(() => {});
  await give(Answer.Unavailable({ error: new Error("Offline") }));
  expect(query.read()).toEqual(LiveRead.Failed({ error: new Error("Offline") }));
  await answer("kept");
  await give(Answer.Unavailable({ error: new Error("Offline") }));
  expect(query.read()).toEqual(LiveRead.Saved({ data: "kept" }));
  expect([...app.saved].join()).toContain("kept");
  expect(app.errors).toEqual([]);
  await give(Answer.Failed({ error: new Error("Not a member") }));
  expect(query.read()._tag).toBe("Failed");
  expect([...app.saved].join()).not.toContain("kept");
  expect(app.errors).toEqual(["Not a member"]);
  // The next component asks again.
  stop();
  expect(app.read(server).read()).toEqual(LiveRead.Loading());
});

test("a refused server's copies go and another server's stay, and signing out deletes them all", async () => {
  const one = fakeServer("organization:one"),
    two = fakeServer("organization:two");
  const app = launch();
  app.signIn();
  for (const { server, answer } of [one, two]) {
    app.read(server).subscribe(() => {});
    await answer("of " + server.name);
  }
  app.run(() => app.live.forgetServer("organization:one"));
  expect(app.read(one.server).read()).toEqual(LiveRead.Loading());
  expect(app.read(two.server).read()).toEqual(LiveRead.Live({ data: "of organization:two" }));
  expect([...app.saved].join()).not.toContain("of organization:one");

  let told = 0;
  app.live.onForgotten(() => {
    told++;
  });
  app.run(() => app.live.forget());
  await settle();
  expect(told).toBe(1);
  expect(app.saved.size).toBe(0);
  expect(two.following()).toBe(0);
  expect(app.read(two.server).read()).toEqual(LiveRead.Loading());
});

test("copies that can't be deleted at first are tried again, and those that never can be are said to be left", async () => {
  const { server, answer } = fakeServer();
  const disk = { refusals: 0 };
  const app = launch(new Map(), { disk });
  app.signIn();
  app.read(server).subscribe(() => {});
  await answer("alice's");
  disk.refusals = Infinity;
  expect(app.run(() => app.live.forget())).toBe(false);
  expect(app.read(server).read()).toEqual(LiveRead.Loading());
  expect([...app.saved].join()).toContain("alice's");
  disk.refusals = 2;
  expect(app.run(() => app.live.forget())).toBe(true);
  expect(app.saved.size).toBe(0);
});

test("another account never reads what couldn't be deleted, and the next launch deletes it", async () => {
  const { server, answer } = fakeServer();
  const disk = { refusals: 0 };
  const first = launch(new Map(), { disk });
  first.signIn();
  first.read(server).subscribe(() => {});
  await answer("alice's");

  disk.refusals = Infinity;
  const second = launch(first.saved, { disk });
  second.signIn(bob);
  expect(second.read(server).read()).toEqual(LiveRead.Loading());
  expect([...second.saved].join()).toContain("alice's");

  disk.refusals = 0;
  const third = launch(first.saved, { disk });
  expect(third.run(() => third.live.resumeSession({ token: TOKEN }))).toEqual(Option.some(bob));
  expect([...third.saved].join()).not.toContain("alice");
});

test("a refused server's copies that can't be deleted are never shown again, and the next launch deletes them and no other server's", async () => {
  const one = fakeServer("organization:one"),
    two = fakeServer("organization:two");
  const disk = { refusals: 0 };
  const first = launch(new Map(), { disk });
  first.signIn();
  for (const { server, answer } of [one, two]) {
    first.read(server).subscribe(() => {});
    await answer("of " + server.name);
  }
  disk.refusals = Infinity;
  first.run(() => first.live.forgetServer("organization:one"));
  await settle();
  await one.answer("late");
  expect(first.read(one.server).read()).toEqual(LiveRead.Live({ data: "late" }));
  expect([...first.saved].join()).not.toContain("late");

  const second = launch(first.saved, { disk });
  expect(second.run(() => second.live.resumeSession({ token: TOKEN }))).toEqual(Option.some(alice));
  expect(second.read(one.server).read()).toEqual(LiveRead.Loading());
  expect(second.read(two.server).read()).toEqual(LiveRead.Saved({ data: "of organization:two" }));
  expect([...second.saved].join()).toContain("of organization:one");

  disk.refusals = 0;
  const third = launch(first.saved, { disk });
  third.run(() => third.live.resumeSession({ token: TOKEN }));
  expect([...third.saved].join()).not.toContain("organization:one");
  expect(third.read(two.server).read()).toEqual(LiveRead.Saved({ data: "of organization:two" }));
  // The account may be let in again, and its copies are then kept as before.
  third.read(one.server).subscribe(() => {});
  await one.answer("let in again");
  expect([...third.saved].join()).toContain("let in again");
});

test("a page that couldn't be drawn starts again from the server's answer", async () => {
  const { server, answer } = fakeServer();
  const app = launch();
  app.signIn();
  const shown = app.read(server, { workflow: "shown" });
  shown.subscribe(() => {});
  const stop = app.read(server, { workflow: "broken" }).subscribe(() => {});
  await answer("answer");
  stop();
  app.run(() => app.live.forgetUnread());
  expect(app.read(server, { workflow: "broken" }).read()).toEqual(LiveRead.Loading());
  expect(app.read(server, { workflow: "shown" })).toBe(shown);
  expect(shown.read()).toEqual(LiveRead.Live({ data: "answer" }));
  expect([...app.saved.keys()].join()).not.toContain("broken");
});

test("only what a server answers now is heard, and a server with nothing but a saved copy is still known", async () => {
  const { server, give, answer } = fakeServer("organization:left & gone/ü");
  const first = launch();
  first.signIn();
  first.read(server).subscribe(() => {});
  await answer("one");
  await answer("one");
  await give(Answer.Interrupted());
  await give(Answer.Unavailable({ error: new Error("Offline") }));
  await give(Answer.Failed({ error: new Error("Broken") }));
  expect(first.heard).toEqual([
    { server: server.name, query: "workflowView:list", data: "one" },
    { server: server.name, query: "workflowView:list", data: "one" },
  ]);
  await answer("two");

  const second = launch(first.saved);
  second.signIn();
  expect([...second.run(() => second.live.getServers())]).toEqual([server.name]);
  expect(second.read(server).read()).toEqual(LiveRead.Saved({ data: "two" }));
  expect(second.heard).toEqual([]);
  second.run(() => second.live.forgetServer(server.name));
  expect([...second.run(() => second.live.getServers())]).toEqual([server.name]);
  expect([...launch(second.saved).saved.keys()].join()).not.toContain("organization");
});

test("storage that fails costs the saved copy, not the page", async () => {
  const { server, answer } = fakeServer();
  const app = launch(new Map(), { full: true });
  app.signIn();
  const query = app.read(server);
  query.subscribe(() => {});
  await answer("shown");
  expect(query.read()).toEqual(LiveRead.Live({ data: "shown" }));
  expect(app.saved.size).toBe(0);
});

test("transient Server Error and network faults preserve cached copies on screen and on disk across reload", async () => {
  const { server, give, answer } = fakeServer("jive");
  const first = launch();
  first.signIn();
  const query = first.read(server);
  query.subscribe(() => {});
  await answer({ username: "alice", createdAt: 1, passkeys: [] });
  expect(query.read()._tag).toBe("Live");

  // Simulate a transient Convex backend Server Error arriving through Answer.Failed.
  const serverError = new ConvexServerFault({
    server: "jive",
    kind: "serverError",
    cause: new Error("[CONVEX Q(accounts:me)] [Request ID: 0a1b2c] Server Error"),
  });
  await give(Answer.Failed({ error: serverError }));
  expect(query.read()).toEqual(LiveRead.Saved({ data: { username: "alice", createdAt: 1, passkeys: [] } }));
  expect([...first.saved].join()).toContain("alice");

  // Raw Convex Server Error message and ConvexNetworkError also keep cached copies intact.
  await give(Answer.Failed({ error: new Error("[CONVEX Q(accounts:me)] [Request ID: 9999] Server Error") }));
  await give(Answer.Failed({ error: new ConvexNetworkError({ server: "jive", cause: new TypeError("Failed to fetch") }) }));
  expect(query.read()).toEqual(LiveRead.Saved({ data: { username: "alice", createdAt: 1, passkeys: [] } }));
  expect([...first.saved].join()).toContain("alice");

  // A fresh launch still resumes the cached copy from disk instead of falling back to an empty error screen.
  const reloaded = launch(first.saved);
  expect(reloaded.run(() => reloaded.live.resumeSession({ token: TOKEN }))).toEqual(Option.some(alice));
  expect(reloaded.read(server).read()).toEqual(LiveRead.Saved({ data: { username: "alice", createdAt: 1, passkeys: [] } }));
});

test("a genuine ConvexRefusal still evicts the cached copy from memory and disk", async () => {
  const { server, give, answer } = fakeServer("jive");
  const app = launch();
  app.signIn();
  const query = app.read(server);
  query.subscribe(() => {});
  await answer({ username: "alice", marker: "cached-account-copy", createdAt: 1, passkeys: [] });
  expect([...app.saved].join()).toContain("cached-account-copy");

  const refusal = new ConvexRefusal({
    server: "jive",
    data: "The session token opens no live session. Sign in again.",
    cause: new ConvexError("The session token opens no live session. Sign in again."),
  });
  await give(Answer.Failed({ error: refusal }));
  expect(query.read()._tag).toBe("Failed");
  expect([...app.saved].join()).not.toContain("cached-account-copy");
  expect(app.errors.length).toBe(1);
});

/** The answer a read once shows, and when it was read. */
const keptOf = (read: LiveRead<{ readonly data: unknown; readonly readAt: number }>) => {
  if (read._tag !== "Live" && read._tag !== "Saved") throw new Error("nothing is shown: " + read._tag);
  return read.data;
};

test("a query read once is followed only until it answers, keeps its answer with when it was read, and is read again only when asked", async () => {
  const { server, following, answer } = fakeServer();
  const app = launch();
  app.signIn();
  const query = app.readOnce(server);
  expect(app.readOnce(server)).toBe(query);
  expect(app.read(server)).not.toBe(query);
  const stop = query.subscribe(() => {});
  await settle();
  expect(following()).toBe(1);
  expect(query.isReading()).toBe(true);
  const before = Date.now();
  await answer(["one"]);
  expect(following()).toBe(0);
  expect(query.isReading()).toBe(false);
  const first = query.read();
  expect(first._tag).toBe("Live");
  expect(keptOf(first).data).toEqual(["one"]);
  expect(keptOf(first).readAt).toBeGreaterThanOrEqual(before);

  await answer(["changed while nobody follows"]);
  expect(query.read()).toBe(first);

  query.readAgain();
  await settle();
  expect(following()).toBe(1);
  expect(query.isReading()).toBe(true);
  expect(query.read()).toBe(first);
  await answer(["two"]);
  expect(keptOf(query.read()).data).toEqual(["two"]);
  expect(following()).toBe(0);
  stop();
});

test("the next launch shows what was read once, with when it was read, until it is read again", async () => {
  const { server, answer } = fakeServer();
  const first = launch();
  first.signIn();
  const stop = first.readOnce(server).subscribe(() => {});
  await answer(["one"]);
  const { readAt } = keptOf(first.readOnce(server).read());
  stop();

  const second = launch(first.saved);
  second.signIn();
  expect(second.readOnce(server).read()).toEqual(LiveRead.Saved({ data: { data: ["one"], readAt } }));
  expect(second.read(server).read()).toEqual(LiveRead.Saved({ data: ["one"] }));
});

test("a copy saved without its time is shown by a live query, but not by a read once, which can't say when it was read", async () => {
  const { server, answer } = fakeServer();
  const first = launch();
  first.signIn();
  first.read(server).subscribe(() => {});
  await answer(["one"]);
  // As a version before 0.92.7 saved it: the copy without its time.
  const Older = Schema.fromJsonString(Schema.Struct({ shape: Schema.String, value: Schema.Unknown }));
  for (const [key, text] of first.saved) {
    const maybeOlder = Schema.decodeUnknownOption(Older)(text);
    if (Option.isSome(maybeOlder)) first.saved.set(key, JSON.stringify(maybeOlder.value));
  }

  const second = launch(first.saved);
  second.signIn();
  expect(second.read(server).read()).toEqual(LiveRead.Saved({ data: ["one"] }));
  expect(second.readOnce(server).read()).toEqual(LiveRead.Loading());
});
