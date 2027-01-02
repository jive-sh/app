import { Clock, Duration, Effect, Equal, Layer, Option, pipe, Stream } from "effect";
import { keepAlive, make, setIdleTTL } from "effect/reactivity/Atom";
import { AtomRegistry, layer as atomRegistryLive } from "effect/reactivity/AtomRegistry";
import { isTransientConvexFailure } from "../errors";
import { getFunctionName } from "../functions";
import { hasData, LiveRead } from "../liveRead";
import { Answer, type LiveServer } from "../liveServer";
import { valueJson } from "../valueJson";
import {
  LiveData,
  AnswerListener,
  SubscriptionLinger,
  type ILiveData,
  type IAnswerListener,
  type KeptAnswer,
  type LiveQuery,
  type LiveRequest,
  type OnceQuery,
} from "./interface";
import { SavedCopies, type CopyName, type ISavedCopies, type Owner } from "./savedCopies/interface";

interface Entry extends LiveQuery {
  readonly kind: "live" | "once";
  reset(): void;
  isRead(): boolean;
  readonly name: CopyName;
}
interface OnceEntry extends Entry, OnceQuery {
  readonly kind: "once";
  read(): LiveRead<KeptAnswer>;
}

/** The answer a read once waits for: one, or a refusal that waiting won't change. */
const isFinal = (answer: Answer) => answer._tag === "Answered" || (answer._tag === "Failed" && !isTransientConvexFailure(answer.error));

class LiveDataImpl implements ILiveData {
  private readonly servers = new Map<LiveServer, Map<string, Entry>>();
  private readonly listeners = new Set<() => void>();
  private forgotten = 0;
  private maybeSession = Option.none<string>();

  constructor(
    private readonly copies: ISavedCopies,
    private readonly listener: IAnswerListener,
    private readonly registry: AtomRegistry,
    private readonly linger: Duration.Duration,
  ) {}

  *query(request: LiveRequest) {
    const { entries, key } = this.placeOf(request, "live");
    const maybeExisting = Option.fromUndefinedOr(entries.get(key));
    if (Option.isSome(maybeExisting)) return maybeExisting.value;
    const entry = yield* this.newEntry(request, () => {
      entries.delete(key);
    });
    entries.set(key, entry);
    return entry;
  }

  *readOnce(request: LiveRequest) {
    const { entries, key } = this.placeOf(request, "once");
    const maybeExisting = Option.filter(Option.fromUndefinedOr(entries.get(key)), (entry): entry is OnceEntry => entry.kind === "once");
    if (Option.isSome(maybeExisting)) return maybeExisting.value;
    const entry = yield* this.newOnceEntry(request, () => {
      entries.delete(key);
    });
    entries.set(key, entry);
    return entry;
  }

  *openSession({ token, owner }: { readonly token: string; readonly owner: Owner }) {
    if (Option.exists(this.maybeSession, (open) => open !== token)) yield* this.forget();
    this.maybeSession = Option.some(token);
    yield* this.copies.open(owner);
  }

  *resumeSession({ token }: { readonly token: string }) {
    const maybeOwner = yield* this.copies.getSavedOwner();
    if (Option.isSome(maybeOwner)) yield* this.openSession({ token, owner: maybeOwner.value });
    return maybeOwner;
  }

  *getSavedAnswer(name: CopyName) {
    return Option.map(yield* this.copies.get(name), ({ value }) => value);
  }

  *forget() {
    this.maybeSession = Option.none();
    const isDeleted = yield* this.copies.close();
    this.registry.reset();
    this.servers.clear();
    this.forgotten++;
    for (const listener of [...this.listeners]) listener();
    return isDeleted;
  }

  *getServers() {
    return new Set([...[...this.servers.keys()].map(({ name }) => name), ...(yield* this.copies.getSavedServers())]);
  }

  *forgetServer(name: string) {
    yield* this.copies.removeServer(name);
    for (const [server, entries] of this.servers) {
      if (server.name === name) for (const entry of entries.values()) entry.reset();
    }
  }

  *forgetServerCopies(name: string) {
    yield* this.copies.removeServer(name);
    for (const [server, entries] of this.servers) {
      if (server.name !== name) continue;
      for (const [key, entry] of entries) {
        if (entry.isRead()) continue;
        entries.delete(key);
        entry.reset();
      }
    }
  }

  *forgetUnread() {
    for (const entries of this.servers.values()) {
      for (const [key, entry] of entries) {
        if (entry.isRead()) continue;
        entries.delete(key);
        entry.reset();
        yield* this.copies.remove(entry.name);
      }
    }
  }

  // React holds these two apart from the service, so they are bound to it.
  readonly generation = () => this.forgotten;

  readonly onForgotten = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  /** Where a query's entry is kept: by its server, and by how it is read, whether it is kept, and what it is asked. */
  private placeOf({ server, query, args, cache }: LiveRequest, kind: Entry["kind"]) {
    const entries = Option.getOrElse(Option.fromUndefinedOr(this.servers.get(server)), () => new Map<string, Entry>());
    this.servers.set(server, entries);
    return { entries, key: JSON.stringify([kind, cache, getFunctionName(query), valueJson.write(args)]) };
  }

  private *newOnceEntry({ server, query, args, cache }: LiveRequest, dropped: () => void): Effect.fn.Return<OnceEntry> {
    const { copies, listener, registry } = this;
    const name: CopyName = { server: server.name, query: getFunctionName(query), args };
    const last = make<LiveRead<KeptAnswer>>(LiveRead.Loading());
    const copy = cache ? keepAlive(last) : last;
    const reading = keepAlive(make(false));
    // A copy saved without its time can't say when it was read, so it isn't shown.
    const maybeSaved = cache ? yield* copies.get(name) : Option.none();
    const maybeKept = Option.flatMap(maybeSaved, ({ value, maybeSavedAt }) => Option.map(maybeSavedAt, (readAt) => ({ data: value, readAt })));
    if (Option.isSome(maybeKept)) registry.set(copy, LiveRead.Saved({ data: maybeKept.value }));

    const failedWhileEmpty = (error: Error) => {
      if (registry.get(copy)._tag === "Loading") registry.set(copy, LiveRead.Failed({ error }));
    };
    const hear = Answer.$match({
      Answered: Effect.fn(function* ({ data }) {
        const readAt = yield* Clock.currentTimeMillis;
        registry.set(copy, LiveRead.Live({ data: { data, readAt } }));
        if (cache) yield* copies.save(name, { value: data, savedAt: readAt });
        yield* listener.answered({ server: name.server, query: name.query, data });
      }),
      Failed: Effect.fn(function* ({ error }) {
        if (isTransientConvexFailure(error)) return failedWhileEmpty(error);
        registry.set(copy, LiveRead.Failed({ error }));
        if (cache) yield* copies.remove(name);
        yield* listener.failed({ server: name.server, error, args });
      }),
      Unavailable: ({ error }) => Effect.sync(() => failedWhileEmpty(error)),
      Interrupted: () => Effect.void,
    });
    const once = setIdleTTL(
      make(
        Effect.gen(function* () {
          yield* Effect.addFinalizer(() =>
            Effect.sync(() => {
              registry.set(reading, false);
              if (!cache) dropped();
            }),
          );
          registry.set(reading, true);
          yield* pipe(server.answers({ query, args }), Stream.takeUntil(isFinal), Stream.runForEach(hear));
          registry.set(reading, false);
        }),
      ),
      Duration.zero,
    );

    let components = 0;
    return {
      kind: "once",
      name,
      isRead: () => components > 0,
      read: () => registry.get(copy),
      isReading: () => registry.get(reading),
      reset: () => {
        registry.set(copy, LiveRead.Loading());
        registry.refresh(once);
      },
      readAgain: () => registry.refresh(once),
      subscribe(changed) {
        components++;
        const stops = [registry.subscribe(copy, changed), registry.subscribe(reading, changed), registry.mount(once)];
        return () => {
          for (const stop of stops) stop();
          components--;
        };
      },
    };
  }

  private *newEntry({ server, query, args, cache }: LiveRequest, dropped: () => void): Effect.fn.Return<Entry> {
    const { copies, listener, registry } = this;
    const name: CopyName = { server: server.name, query: getFunctionName(query), args };
    const last = make<LiveRead<unknown>>(LiveRead.Loading());
    const copy = cache ? keepAlive(last) : last;
    const maybeSaved = cache ? yield* copies.get(name) : Option.none();
    if (Option.isSome(maybeSaved)) registry.set(copy, LiveRead.Saved({ data: maybeSaved.value.value }));

    const noLongerLive = () => {
      const shown = registry.get(copy);
      if (shown._tag === "Live") registry.set(copy, LiveRead.Saved({ data: shown.data }));
    };
    const hear = Answer.$match({
      Answered: Effect.fn(function* ({ data }) {
        const shown = registry.get(copy);
        // A new connection answers every query again. The same answer stays the same object, so nothing is drawn again for it.
        const known = hasData(shown) && Equal.equals(shown.data, data);
        if (!known || shown._tag !== "Live") registry.set(copy, LiveRead.Live({ data: known ? shown.data : data }));
        if (cache && !known) yield* copies.save(name, { value: data, savedAt: yield* Clock.currentTimeMillis });
        yield* listener.answered({ server: name.server, query: name.query, data });
      }),
      Failed: Effect.fn(function* ({ error }) {
        if (isTransientConvexFailure(error)) {
          noLongerLive();
          if (registry.get(copy)._tag === "Loading") registry.set(copy, LiveRead.Failed({ error }));
          return;
        }
        registry.set(copy, LiveRead.Failed({ error }));
        if (cache) yield* copies.remove(name);
        yield* listener.failed({ server: name.server, error, args });
      }),
      Unavailable: ({ error }) =>
        Effect.sync(() => {
          noLongerLive();
          if (registry.get(copy)._tag === "Loading") registry.set(copy, LiveRead.Failed({ error }));
        }),
      Interrupted: () => Effect.sync(noLongerLive),
    });
    const live = setIdleTTL(
      make(
        Effect.gen(function* () {
          yield* Effect.addFinalizer(() => Effect.sync(cache ? noLongerLive : dropped));
          yield* Stream.runForEach(server.answers({ query, args }), hear);
        }),
      ),
      cache ? this.linger : Duration.zero,
    );

    let components = 0;
    /** Forgets the answer, and follows the query again if it is still followed. */
    const askAgain = () => {
      registry.set(copy, LiveRead.Loading());
      registry.refresh(live);
    };
    return {
      kind: "live",
      name,
      isRead: () => components > 0,
      read: () => registry.get(copy),
      reset: askAgain,
      subscribe(changed) {
        components++;
        const stopReading = registry.subscribe(copy, changed);
        const stopLive = registry.mount(live);
        return () => {
          stopReading();
          stopLive();
          // A failed query isn't worth keeping: the next component asks the server again, as a retry does.
          if (--components === 0 && registry.get(copy)._tag === "Failed") askAgain();
        };
      },
    };
  }
}

export const LiveDataLive = Layer.provide(
  Layer.effect(
    LiveData,
    Effect.gen(function* () {
      return new LiveDataImpl(yield* SavedCopies, yield* AnswerListener, yield* AtomRegistry, yield* SubscriptionLinger);
    }),
  ),
  atomRegistryLive,
);
