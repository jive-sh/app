/** Lets existing HTTP route fixtures stand in for Convex's socket. Backend integration tests connect directly. */
export function installFixtureSocket({ origin }: { origin: string }) {
  type Query = { queryId: number; udfPath: string; args: unknown[] };
  type Message =
    | { type: "Authenticate"; tokenType: "User" | "None"; value?: string; baseVersion: number }
    | { type: "ModifyQuerySet"; newVersion: number; modifications: ({ type: "Add" } & Query | { type: "Remove"; queryId: number })[] }
    | ({ type: "Mutation" | "Action"; requestId: number } & Omit<Query, "queryId">);
  type Response = { status: "success"; value: unknown; logLines?: string[] }
    | { status: "error"; errorMessage: string; errorData?: unknown; logLines?: string[] };

  const NativeSocket = globalThis.WebSocket;
  const request = window.fetch.bind(window);
  const sockets = new Set<FixtureSocket>();
  const refreshed = () => { for (const socket of sockets) socket.refresh(); };
  window.fetch = (async (...args: Parameters<typeof request>) => {
    const answer = await request(...args);
    const input = args[0];
    const url = new URL(input instanceof Request ? input.url : input, location.href);
    if (url.origin === origin && /\/api\/(mutation|action)$/.test(url.pathname)) refreshed();
    return answer;
  }) as typeof window.fetch;
  window.addEventListener("focus", refreshed);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) refreshed(); });
  // A test drops the connections, or takes the page offline until it says otherwise. Convex's client reconnects by itself.
  let offline = false;
  const dropAll = () => { for (const socket of [...sockets]) socket.drop(); };
  window.addEventListener("fixture-drop", dropAll);
  window.addEventListener("fixture-offline", () => { offline = true; dropAll(); });
  window.addEventListener("fixture-online", () => { offline = false; window.dispatchEvent(new Event("online")); });

  // A suspended page's clock moves on while its timers stand still.
  const now = Date.now.bind(Date);
  let suspendedFor = 0;
  Date.now = () => now() + suspendedFor;
  window.addEventListener("fixture-suspended", (event) => { suspendedFor += (event as CustomEvent<number>).detail; });
  const expired = (token: string) => {
    const claims = token.split(".")[1];
    return claims !== undefined && JSON.parse(atob(claims.replaceAll("-", "+").replaceAll("_", "/"))).exp * 1000 <= Date.now();
  };
  /** Every message an organization's server got with an expired token, or a read or call it got with none. */
  const untrusted: string[] = [];
  Object.assign(window, { fixtureUntrusted: untrusted });
  const needsToken = (path: string) => /^(connectors|workflowView|workflows|proposals|workflowComments)[:.]/.test(path);

  function timestamp(value: number): string {
    const bytes = new Uint8Array(8);
    new DataView(bytes.buffer).setUint32(0, value, true);
    return btoa(String.fromCharCode(...bytes));
  }

  async function call(operation: "query" | "mutation" | "action", { udfPath, args }: Omit<Query, "queryId">, token?: string): Promise<Response> {
    try {
      const response = await request(origin + "/api/" + operation, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(operation === "query" ? { "X-Jive-Fixture-Subscription": "true" } : {}),
          ...(token ? { "X-Jive-Fixture-Token": token } : {}),
        },
        body: JSON.stringify({ path: udfPath, args, format: "convex_encoded_json" }),
      });
      const json = await response.json();
      if (response.ok) return json as Response;
    } catch {}
    return { status: "error", errorMessage: "Failed to fetch" };
  }

  class FixtureSocket extends EventTarget {
    onopen: (() => void) | null = null;
    onmessage: ((event: MessageEvent) => void) | null = null;
    onclose: ((event: CloseEvent) => void) | null = null;
    readyState: number = NativeSocket.CONNECTING;
    private queries = new Map<number, Query>();
    private reads = new Map<number, object>();
    private version = { querySet: 0, identity: 0, ts: timestamp(0) };
    private counter = 0;
    private token?: string;
    /** The last token sent, whether or not it was accepted yet. */
    private presented?: string;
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
        this.onopen?.();
      });
    }

    close() {
      this.readyState = NativeSocket.CLOSED;
      sockets.delete(this);
      queueMicrotask(() => this.onclose?.(new CloseEvent("close", { code: 1000 })));
    }

    drop() {
      this.readyState = NativeSocket.CLOSED;
      sockets.delete(this);
      this.onclose?.(new CloseEvent("close", { code: 1006 }));
    }

    private publish(message: unknown) {
      if (this.readyState === NativeSocket.OPEN) this.onmessage?.(new MessageEvent("message", { data: JSON.stringify(message) }));
    }

    private async read(query: Query) {
      const { queryId } = query;
      const current = {};
      this.reads.set(queryId, current);
      const result = await call("query", query, this.token);
      if (this.reads.get(queryId) !== current || this.queries.get(queryId) !== query) return undefined;
      const metadata = { queryId, logLines: result.logLines ?? [], journal: null };
      return result.status === "success" ? { type: "QueryUpdated", ...metadata, value: result.value }
        : { type: "QueryFailed", ...metadata, errorMessage: result.errorMessage, errorData: result.errorData };
    }

    private transition(modifications: unknown[], change: { querySet?: number; identity?: number } = {}, mutation?: { requestId: number; value: unknown }) {
      const startVersion = this.version;
      const ts = timestamp(++this.counter);
      this.version = { ...startVersion, ...change, ts };
      if (mutation !== undefined) this.publish({ type: "MutationResponse", requestId: mutation.requestId, success: true, result: mutation.value, ts, logLines: [] });
      this.publish({ type: "Transition", startVersion, endVersion: this.version, modifications });
    }

    private update(query: Query) {
      void this.read(query).then((change) => { if (change !== undefined) this.transition([change]); });
    }

    refresh() {
      for (const query of this.queries.values()) this.update(query);
    }

    send(data: string) {
      const message = JSON.parse(data) as Message;
      if (message.type === "Authenticate") this.presented = message.value;
      if (this.presented !== undefined && expired(this.presented)) untrusted.push(message.type + " with an expired token");
      const paths = message.type === "Mutation" || message.type === "Action" ? [message.udfPath]
        : message.type === "ModifyQuerySet" ? message.modifications.flatMap((change) => change.type === "Add" ? [change.udfPath] : []) : [];
      if (this.presented === undefined && paths.some(needsToken)) untrusted.push(message.type + " with no token");
      if (message.type === "Authenticate") queueMicrotask(() => {
        if (message.value !== undefined && expired(message.value)) {
          return this.publish({ type: "AuthError", error: "Token expired", baseVersion: message.baseVersion, authUpdateAttempted: true });
        }
        this.token = message.tokenType === "User" ? message.value : undefined;
        this.transition([], { identity: message.baseVersion + 1 });
        this.refresh();
      });
      if (message.type === "ModifyQuerySet") queueMicrotask(() => {
        const added: Query[] = [], removed: { type: "QueryRemoved"; queryId: number }[] = [];
        for (const modification of message.modifications) {
          const { queryId } = modification;
          if (modification.type === "Add") {
            this.queries.set(queryId, modification);
            added.push(modification);
          } else {
            this.queries.delete(queryId);
            this.reads.delete(queryId);
            removed.push({ type: "QueryRemoved", queryId });
          }
        }
        this.transition(removed, { querySet: message.newVersion });
        for (const query of added) this.update(query);
      });
      // An action is answered like a mutation, by the route fixture under /api/action, and reads again what it may have changed.
      if (message.type === "Mutation" || message.type === "Action") this.pendingMutations = this.pendingMutations.then(async () => {
        const result = await call(message.type === "Action" ? "action" : "mutation", message, this.token);
        if (message.type === "Action") {
          // Convex answers an action on its own: its result, with no transition of the queries.
          this.publish(result.status === "success"
            ? { type: "ActionResponse", requestId: message.requestId, success: true, result: result.value, logLines: result.logLines ?? [] }
            : { type: "ActionResponse", requestId: message.requestId, success: false, result: result.errorMessage, errorData: result.errorData, logLines: result.logLines ?? [] });
          if (result.status === "success") this.refresh();
          return;
        }
        if (result.status === "success") {
          const updated = await Promise.all([...this.queries.values()].map((query) => this.read(query)));
          this.transition(updated.filter((change) => change !== undefined), {},
            { requestId: message.requestId, value: result.value });
        } else this.publish({ type: "MutationResponse", requestId: message.requestId, success: false,
          result: result.errorMessage, errorData: result.errorData, logLines: result.logLines ?? [] });
      });
    }

  }

  globalThis.WebSocket = class MockConvexWebSocket extends NativeSocket {
    constructor(address: string | URL, protocols?: string | string[]) {
      if (new URL(address).host === new URL(origin).host) return new FixtureSocket() as unknown as WebSocket;
      super(address, protocols);
    }
  };
}
