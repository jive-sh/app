import { Array as Arr, Option, pipe, Predicate, Schema } from "effect";
import { ORG_SESSION_TOKEN_PREFIX } from "../../src/convex/orgSessionToken";
import { ABSENT } from "../../src/testDoubles/absent";
import { readMessage, type Message, type Query } from "./convexMessages";
import { logWarning } from "./log";

/** What a route of the test answers a function with. */
const Answer = Schema.Union([
  Schema.Struct({ status: Schema.Literal("success"), value: Schema.Unknown, logLines: Schema.optionalKey(Schema.Unknown) }),
  Schema.Struct({
    status: Schema.Literal("error"),
    errorMessage: Schema.String,
    errorData: Schema.optionalKey(Schema.Unknown),
    logLines: Schema.optionalKey(Schema.Unknown),
  }),
]);
type Answer = typeof Answer.Type;

const readAnswer = Schema.decodeUnknownSync(Answer);
const readSessionTokenArg = Schema.decodeUnknownOption(Schema.Struct({ sessionToken: Schema.String }));
const sessionTokenIn = (args: ReadonlyArray<unknown>): Option.Option<string> =>
  pipe(
    Arr.head(args),
    Option.flatMap(readSessionTokenArg),
    Option.map(({ sessionToken }) => sessionToken),
    Option.filter((token) => token.startsWith(ORG_SESSION_TOKEN_PREFIX)),
  );

/** What an answer says of a function that failed. */
const failureOf = ({ status: _, logLines: __, ...failure }: Extract<Answer, { readonly status: "error" }>) => failure;

declare global {
  interface Window {
    /** Organization calls that did not include a session argument. */
    readonly fixtureUntrusted: ReadonlyArray<string>;
  }
}

/** Lets existing HTTP route fixtures stand in for Convex's socket. Backend integration tests connect directly. */
export function installFixtureSocket({ origin }: { readonly origin: string }): void {
  const NativeSocket = globalThis.WebSocket;
  const request = window.fetch.bind(window);
  const sockets = new Set<FixtureSocket>();
  const refreshed = () => {
    for (const socket of sockets) socket.refresh();
  };
  Object.assign(window, {
    fetch: async (...args: Parameters<typeof request>) => {
      const answer = await request(...args);
      const [input] = args;
      const url = new URL(input instanceof Request ? input.url : input, location.href);
      if (url.origin === origin && /\/api\/(mutation|action)$/.test(url.pathname)) refreshed();
      return answer;
    },
  });
  window.addEventListener("focus", refreshed);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) refreshed();
  });
  // A test drops the connections, or takes the page offline until it says otherwise. Convex's client reconnects by itself.
  let offline = false;
  const dropAll = () => {
    for (const socket of [...sockets]) socket.drop();
  };
  window.addEventListener("fixture-drop", dropAll);
  window.addEventListener("fixture-offline", () => {
    offline = true;
    dropAll();
  });
  window.addEventListener("fixture-online", () => {
    offline = false;
    window.dispatchEvent(new Event("online"));
  });

  // A suspended page's clock moves on while its timers stand still.
  const now = Date.now.bind(Date);
  let suspendedFor = 0;
  Date.now = () => now() + suspendedFor;
  window.addEventListener("fixture-suspended", (event) => {
    if (event instanceof CustomEvent) suspendedFor += Number(event.detail);
  });
  const untrusted: Array<string> = [];
  Object.assign(window, { fixtureUntrusted: untrusted });
  const needsToken = (path: string) => /^(connectors|workflowView|workflows|proposals|workflowComments)[:.]/.test(path);

  function timestamp(value: number): string {
    const bytes = new Uint8Array(8);
    new DataView(bytes.buffer).setUint32(0, value, true);
    return btoa(String.fromCharCode(...bytes));
  }

  async function call({
    operation,
    query,
  }: {
    readonly operation: "query" | "mutation" | "action";
    readonly query: Pick<Query, "udfPath" | "args">;
  }): Promise<Answer> {
    try {
      const response = await request(origin + "/api/" + operation, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(operation === "query" ? { "X-Jive-Fixture-Subscription": "true" } : {}),
        },
        body: JSON.stringify({ path: query.udfPath, args: query.args, format: "convex_encoded_json" }),
      });
      if (response.ok) return readAnswer(await response.json());
    } catch (cause) {
      logWarning("The fixture's socket got no answer", cause);
    }
    return { status: "error", errorMessage: "Failed to fetch" };
  }

  /** Calls what the client set on the socket, if it set anything. */
  const tell = (handler: unknown, ...args: ReadonlyArray<unknown>) => {
    if (Predicate.isFunction(handler)) Reflect.apply(handler, globalThis, args);
  };

  class FixtureSocket extends EventTarget {
    onopen: unknown = () => {};
    onmessage: unknown = () => {};
    onclose: unknown = () => {};
    readyState: number = NativeSocket.CONNECTING;
    private queries = new Map<number, Query>();
    /** The number of each query's newest read. An older one's answer comes too late. */
    private reads = new Map<number, number>();
    private readsMade = 0;
    private version = { querySet: 0, identity: 0, ts: timestamp(0) };
    private counter = 0;
    private pendingMutations = Promise.resolve();

    constructor() {
      super();
      sockets.add(this);
      // A connection opens in a later task, and listeners added before `onopen` was set hear of it first, as in a browser.
      setTimeout(() => {
        if (this.readyState !== NativeSocket.CONNECTING) return;
        if (offline) return this.drop();
        this.readyState = NativeSocket.OPEN;
        this.dispatchEvent(new Event("open"));
        tell(this.onopen);
      });
    }

    close() {
      this.readyState = NativeSocket.CLOSED;
      sockets.delete(this);
      queueMicrotask(() => tell(this.onclose, new CloseEvent("close", { code: 1000 })));
    }

    drop() {
      this.readyState = NativeSocket.CLOSED;
      sockets.delete(this);
      tell(this.onclose, new CloseEvent("close", { code: 1006 }));
    }

    private publish(message: object) {
      if (this.readyState === NativeSocket.OPEN) tell(this.onmessage, new MessageEvent("message", { data: JSON.stringify(message) }));
    }

    /** What a query's answer changes, none once it is asked again or no longer followed. */
    private async read(query: Query): Promise<Option.Option<object>> {
      const { queryId } = query;
      const read = ++this.readsMade;
      this.reads.set(queryId, read);
      const result = await call({ operation: "query", query });
      if (!Option.contains(Option.fromUndefinedOr(this.reads.get(queryId)), read)) return Option.none();
      const metadata = { queryId, logLines: [], journal: ABSENT };
      return Option.some(
        result.status === "success" ? { type: "QueryUpdated", ...metadata, value: result.value } : { type: "QueryFailed", ...metadata, ...failureOf(result) },
      );
    }

    private transition({
      modifications,
      change,
      before,
    }: {
      readonly modifications: ReadonlyArray<object>;
      readonly change: { readonly querySet: number } | { readonly identity: number } | Record<string, never>;
      /** What is told just before, at the same time stamp. */
      readonly before: (ts: string) => void;
    }) {
      const startVersion = this.version;
      const ts = timestamp(++this.counter);
      this.version = { ...startVersion, ...change, ts };
      before(ts);
      this.publish({ type: "Transition", startVersion, endVersion: this.version, modifications });
    }

    private update(query: Query) {
      this.read(query)
        .then((maybeChange) => {
          if (Option.isSome(maybeChange)) this.transition({ modifications: [maybeChange.value], change: {}, before: () => {} });
        })
        // What goes wrong in the page as it hears the answer is an uncaught error there, which the tests look for.
        .catch(reportError);
    }

    refresh() {
      for (const query of this.queries.values()) this.update(query);
    }

    private authenticate({ baseVersion }: Extract<Message, { readonly type: "Authenticate" }>) {
      this.transition({
        modifications: [],
        change: { identity: baseVersion + 1 },
        before: () => {},
      });
      this.refresh();
    }

    private modify({ modifications, newVersion }: Extract<Message, { readonly type: "ModifyQuerySet" }>) {
      const added = modifications.filter((one) => one.type === "Add");
      const removed = modifications.filter((one) => one.type === "Remove").map(({ queryId }) => ({ type: "QueryRemoved", queryId }));
      for (const query of added) this.queries.set(query.queryId, query);
      for (const { queryId } of removed) {
        this.queries.delete(queryId);
        this.reads.delete(queryId);
      }
      this.transition({ modifications: removed, change: { querySet: newVersion }, before: () => {} });
      for (const query of added) this.update(query);
    }

    /** An action is answered like a mutation, by the route fixture under /api/action, and reads again what it may have changed. */
    private async run(message: Extract<Message, { readonly requestId: number }>) {
      const { requestId } = message;
      const isAction = message.type === "Action";
      const result = await call({
        operation: isAction ? "action" : "mutation",
        query: message,
      });
      const type = isAction ? "ActionResponse" : "MutationResponse";
      if (result.status === "error") {
        const { errorMessage, ...data } = failureOf(result);
        return this.publish({ type, requestId, success: false, result: errorMessage, ...data, logLines: [] });
      }
      const response = { type, requestId, success: true, result: result.value, logLines: [] };
      if (isAction) {
        // Convex answers an action on its own: its result, with no transition of the queries.
        this.publish(response);
        return this.refresh();
      }
      const changes = await Promise.all(Array.from(this.queries.values(), (query) => this.read(query)));
      this.transition({ modifications: Arr.getSomes(changes), change: {}, before: (ts) => this.publish({ ...response, ts }) });
    }

    send(data: string) {
      const message = readMessage(data);
      const calls =
        message.type === "Mutation" || message.type === "Action"
          ? [{ udfPath: message.udfPath, args: message.args }]
          : message.type === "ModifyQuerySet"
            ? message.modifications.flatMap((change) => (change.type === "Add" ? [{ udfPath: change.udfPath, args: change.args }] : []))
            : [];
      if (calls.some(({ udfPath, args }) => needsToken(udfPath) && Option.isNone(sessionTokenIn(args)))) untrusted.push(message.type + " with no token");
      if (message.type === "Authenticate") queueMicrotask(() => this.authenticate(message));
      if (message.type === "ModifyQuerySet") queueMicrotask(() => this.modify(message));
      if (message.type === "Mutation" || message.type === "Action") this.pendingMutations = this.pendingMutations.then(() => this.run(message));
    }
  }

  globalThis.WebSocket = new Proxy(NativeSocket, {
    construct: (target, args: ReadonlyArray<unknown>) =>
      pipe(
        Arr.head(args),
        Option.exists((address) => new URL(String(address)).host === new URL(origin).host),
      )
        ? new FixtureSocket()
        : Reflect.construct(target, args),
  });
}
