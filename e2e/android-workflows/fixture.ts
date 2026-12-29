import { createHash, randomUUID } from "node:crypto";
import { basename, extname, join } from "node:path";
import { activityOfGraph, finishedActivityRuntime, type WorkflowGraph } from "@jive-sh/workflow-platform";
import { Array as Arr, Option, pipe, Schema } from "effect";
import { ORG_SESSION_TOKEN_PREFIX } from "../../src/convex/orgSessionToken";
import { today } from "../../src/reviews/skillRefinement";
import { ABSENT } from "../../src/testDoubles/absent";
import { Graph } from "../../src/workflowDiagram/graph";
import { readMessage, type Message, type Query } from "../support/convexMessages";
import { memberModels, withAgentModels } from "../support/workflowModels";

const origin = "http://127.0.0.1:8765";
const workspace = ".e2e/android-workflows";
const updateDirectory = join(workspace, "update");
const graph = Schema.decodeUnknownSync(Graph)(await Bun.file(join(workspace, "comment-answering.json")).json());
const appConfig = Schema.decodeUnknownSync(Schema.Struct({ expo: Schema.Struct({ version: Schema.String }) }))(await Bun.file("app.json").json());
const {
  fileMetadata: { android: metadata },
} = Schema.decodeUnknownSync(
  Schema.Struct({
    fileMetadata: Schema.Struct({
      android: Schema.Struct({ bundle: Schema.String, assets: Schema.Array(Schema.Struct({ path: Schema.String, ext: Schema.String })) }),
    }),
  }),
)(await Bun.file(join(updateDirectory, "metadata.json")).json());
const assets = new Map<string, ReturnType<typeof Bun.file>>();
const assetFor = async (path: string, fileExtension: string, contentType: string) => {
  const asset = Bun.file(join(updateDirectory, path));
  const key = basename(path, extname(path));
  assets.set(key, asset);
  const hash = createHash("sha256")
    .update(await asset.bytes())
    .digest("base64url");
  return { key, url: origin + "/assets/" + key, hash, fileExtension, contentType };
};
const launchAsset = await assetFor(metadata.bundle, ".hbc", "application/javascript");
const contentTypes = new Map([
  ["html", "text/html"],
  ["js", "application/javascript"],
  ["css", "text/css"],
  ["png", "image/png"],
  ["jpg", "image/jpeg"],
  ["json", "application/json"],
  ["ttf", "font/ttf"],
]);
const contentTypeOf = (extension: string) => Option.getOrElse(Option.fromUndefinedOr(contentTypes.get(extension)), () => "application/octet-stream");
// Every update offered runs the same code. Its id and time make it a newer one.
const updateNow = () => ({ id: randomUUID(), createdAt: new Date().toISOString() });
let update = updateNow();
const manifest = {
  runtimeVersion: appConfig.expo.version,
  launchAsset,
  assets: await Promise.all(metadata.assets.map(({ path, ext }) => assetFor(path, "." + ext, contentTypeOf(ext)))),
  metadata: {},
  extra: {},
};

const now = Date.now();
/** Real access tokens last ten minutes. A test shortens them to outlast one while Jive is away. */
let tokenSeconds = 600;
let tokensIssued = 0;
const issueToken = () => {
  const iat = Math.floor(Date.now() / 1000);
  const claims = Buffer.from(JSON.stringify({ iat, exp: iat + tokenSeconds, number: ++tokensIssued })).toString("base64url");
  return { token: "eyJhbGciOiJub25lIn0." + claims + ".", expiresAt: (iat + tokenSeconds) * 1000 };
};
const readClaims = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Struct({ exp: Schema.Number })));
const tokenExpired = (token: string): boolean => {
  const claims = Option.getOrThrowWith(Arr.get(token.split("."), 1), () => new Error("The app sent a token without claims"));
  return readClaims(Buffer.from(claims, "base64url").toString()).exp * 1000 <= Date.now();
};
const budget = { inUse: 0, limit: 1 };
const budgets = { agents: budget, cpu: budget };
const figures = { lines: [], steps: [], ends: [], budgets };
/** Opened from the acknowledge step in light mode. */
const child: WorkflowGraph = { ...today, name: "postAcknowledgement" };
const childSnapshot = finishedActivityRuntime(
  {
    asOf: now,
    workflow: activityOfGraph(child),
    running: [],
    queued: [],
    arrivals: [],
    attempts: [],
    completions: [],
  },
  { localCounts: "available" },
);
function snapshot(definition: WorkflowGraph) {
  const workflow = activityOfGraph(definition);
  const entry = Option.getOrThrowWith(
    Arr.findFirst(workflow.edges, (edge) => edge.from === "task" && edge.to === "decide"),
    () => new Error("commentAnswering has no task input for Decide"),
  );
  const ignored = { taskId: "not-for-agent", runId: "first", queuedAt: now - 4000, startedAt: now - 3000, endedAt: now - 1000 };
  return finishedActivityRuntime(
    {
      asOf: now,
      workflow,
      running: [],
      queued: [],
      arrivals: [ignored.queuedAt],
      ...Option.match(Option.fromUndefinedOr(definition.modelGroups), { onNone: () => ({}), onSome: () => ({ modelGroups: memberModels(definition) }) }),
      attempts: [{ ...ignored, edge: entry.id, step: "decide" }],
      completions: [{ ...ignored, end: "ignored" }],
    },
    { localCounts: "available" },
  );
}
/** What the servers answer each function. `configure` adds the answers that differ between the two launches. */
const answers = new Map<string, unknown>(
  Object.entries({
    "accounts:me": { username: "android-fixture", createdAt: now, passkeys: [] },
    "linkedDevices:list": { activeWithinMs: 300000, devices: [] },
    "sessions:renew": { username: "android-fixture", sessionExpiresAt: now + 3600000 },
    "organizations:list": [{ name: "jive-sh", codeRepositories: [], convexServer: { hosting: "managed", url: origin } }],
    "organizations:requiredResources": [],
    "organizationMemberships:list": { role: "member", users: [] },
    "connectors:groups": { canConnect: false, categories: [] },
    "workflowView:list": [
      {
        name: graph.name,
        usesAgents: true,
        usesCode: true,
        registered: { version: "fixture", queued: 0, inSteps: 0, ends: [], budgets },
      },
    ],
    "workflowView:counts": figures,
    "workflowView:stepStats": { calls: 0, running: 0, failed: 0, tasks: 0, endStates: [], filesWritten: 0, perTask: { wallSeconds: { median: 0 } } },
    "workflowView:stepRuns": { page: [], isDone: true, continueCursor: "" },
    "workflowView:workflowPause": false,
    "workflowView:spendingLimit": { limit: ABSENT, reading: ABSENT, failedSince: ABSENT, holds: false },
    "workflows:requirements": [],
    "proposals:list": [],
    "proposals:get": ABSENT,
    "workflowComments:list": [],
  }),
);
const childAnswers = new Map<string, unknown>(
  Object.entries({
    "workflowView:workflow": { graph: child, version: "fixture" },
    "workflowView:activityRuntime": childSnapshot,
  }),
);

const timestamp = (value: number) => {
  const bytes = Buffer.alloc(8);
  bytes.writeUInt32LE(value);
  return bytes.toString("base64");
};
const version = () => ({ querySet: 0, identity: 0, ts: timestamp(0) });

type Call = Pick<Query, "udfPath" | "args">;
type Result = { readonly status: "success"; readonly value: unknown } | { readonly status: "error"; readonly errorMessage: string };
const pathOf = ({ udfPath }: Pick<Call, "udfPath">) => udfPath.replace(".js:", ":");
const isAboutChild = Schema.is(Schema.Struct({ workflow: Schema.Literal(child.name) }));
const readSessionTokenArg = Schema.decodeUnknownOption(Schema.Struct({ sessionToken: Schema.String }));
const hasOrgSessionToken = (args: ReadonlyArray<unknown>): boolean =>
  pipe(
    Arr.head(args),
    Option.flatMap(readSessionTokenArg),
    Option.exists(({ sessionToken }) => sessionToken.startsWith(ORG_SESSION_TOKEN_PREFIX)),
  );

const resolve = (call: Call, source: string): Result => {
  const path = pathOf(call);
  console.log(source, path);
  if (path === "organizations:accessToken") return { status: "success", value: issueToken() };
  if (call.args.slice(0, 1).some((args) => isAboutChild(args)) && childAnswers.has(path)) return { status: "success", value: childAnswers.get(path) };
  return answers.has(path) ? { status: "success", value: answers.get(path) } : { status: "error", errorMessage: "No Android fixture answer for " + path };
};

/** What a check-in says of the update that runs, none for the code the app was built with. */
const readCheckIn = Schema.decodeUnknownSync(
  Schema.Struct({
    running: Schema.Struct({
      app: Schema.Struct({ maybeUpdate: Schema.OptionFromOptionalKey(Schema.Struct({ id: Schema.String })) }).pipe(
        Schema.encodeKeys({ maybeUpdate: "update" }),
      ),
    }),
  }),
);
/** The call a request posts, none for a post that calls no function, such as a crash report. */
const getPosted = Schema.decodeUnknownOption(
  Schema.Struct({ udfPath: Schema.String, args: Schema.Array(Schema.Unknown) }).pipe(Schema.encodeKeys({ udfPath: "path" })),
);
const notFound = () => new Response("", { status: 404 });

interface SessionCheck {
  readonly asked: PromiseWithResolvers<void>;
  readonly answered: PromiseWithResolvers<void>;
}
interface Hold {
  readonly http: boolean;
  readonly asked: PromiseWithResolvers<void>;
  readonly released: PromiseWithResolvers<void>;
  readonly reads: Array<() => void>;
}
interface SocketState {
  readonly id: number;
  version: ReturnType<typeof version>;
  counter: number;
  member: boolean;
  maybeToken: Option.Option<string>;
}

/** What another test plays beside the workflows: pages of a website, and functions that answer what they are called with. */
interface Played {
  readonly pages: ReadonlyMap<string, (request: Request) => Promise<Response>>;
  readonly functions: ReadonlyMap<string, (args: unknown) => Promise<unknown>>;
}
const NOTHING_MORE: Played = { pages: new Map(), functions: new Map() };

export function startFixture({ pages, functions }: Played = NOTHING_MORE) {
  let maybeRunningUpdate = Option.none<string>();
  let graphReads = 0;
  let activityReads = 0;
  let connections = 0;
  let maybeSessionCheck = Option.none<SessionCheck>();
  let expiredTokens = 0;
  let memberReads = 0;
  const sockets = new Set<Bun.ServerWebSocket<SocketState>>();
  let maybeHold = Option.none<Hold>();

  /** Changes what one query of a socket shows. */
  const answerQuery = (query: Query, state: SocketState): object => {
    const { queryId } = query;
    const metadata = { queryId, journal: ABSENT, logLines: [] };
    const path = pathOf(query);
    if (/^(connectors|workflowView|workflows|proposals|workflowComments):/.test(path) && !state.member && !hasOrgSessionToken(query.args)) {
      return { type: "QueryFailed", ...metadata, errorMessage: "Missing organization token" };
    }
    if (path === "workflowView:workflow") graphReads++;
    if (path === "workflowView:list") memberReads++;
    if (path === "workflowView:activityRuntime") activityReads++;
    const result = resolve(query, "socket " + state.id);
    return result.status === "success"
      ? { type: "QueryUpdated", ...metadata, value: result.value }
      : { type: "QueryFailed", ...metadata, errorMessage: result.errorMessage };
  };

  function receive(socket: Bun.ServerWebSocket<SocketState>, packet: Message) {
    const state = socket.data;
    const send = (value: object) => {
      socket.send(JSON.stringify(value));
    };
    const transition = (
      change: { readonly querySet: number } | { readonly identity: number } | Record<string, never>,
      modifications: ReadonlyArray<object>,
    ) => {
      const startVersion = state.version;
      state.version = { ...startVersion, ...change, ts: timestamp(++state.counter) };
      send({ type: "Transition", startVersion, endVersion: state.version, modifications });
    };
    if (packet.type === "Authenticate") state.maybeToken = packet.maybeToken;
    const isExpired = Option.exists(state.maybeToken, tokenExpired);
    if (isExpired) expiredTokens++;
    if (packet.type === "Authenticate") {
      if (isExpired) return send({ type: "AuthError", error: "Token expired", baseVersion: packet.baseVersion, authUpdateAttempted: true });
      state.member = packet.tokenType === "User";
      transition({ identity: packet.baseVersion + 1 }, []);
    } else if (packet.type === "ModifyQuerySet") {
      // An organization's server confirms the token first, so held reads leave the app signed in with no data.
      const answer = () =>
        transition(
          { querySet: packet.newVersion },
          packet.modifications.map((change) => (change.type === "Remove" ? { type: "QueryRemoved", queryId: change.queryId } : answerQuery(change, state))),
        );
      Option.match(maybeHold, {
        onNone: answer,
        onSome: ({ reads, asked }) => {
          reads.push(answer);
          asked.resolve();
        },
      });
    } else if (packet.type === "Action" || packet.type === "Mutation") {
      const result = resolve(packet, "socket " + state.id);
      const response = {
        requestId: packet.requestId,
        logLines: [],
        ...(result.status === "success" ? { success: true, result: result.value } : { success: false, result: result.errorMessage }),
      };
      if (packet.type === "Action") return send({ type: "ActionResponse", ...response });
      send({ type: "MutationResponse", ...response, ts: timestamp(state.counter + 1) });
      transition({}, []);
    }
  }

  const answerPosted = async (call: Call): Promise<Result> => {
    const maybePlayed = Option.fromUndefinedOr(functions.get(pathOf(call)));
    if (Option.isNone(maybePlayed)) return resolve(call, "HTTP");
    console.log("HTTP", pathOf(call));
    return { status: "success", value: await maybePlayed.value(Option.getOrElse(Arr.head(call.args), () => ({}))) };
  };

  const server = Bun.serve<SocketState>({
    hostname: "127.0.0.1",
    port: 8765,
    async fetch(request, server) {
      const url = new URL(request.url);
      if (
        url.pathname.endsWith("/sync") &&
        server.upgrade(request, { data: { id: ++connections, version: version(), counter: 0, member: false, maybeToken: Option.none() } })
      )
        return;
      if (url.pathname === "/updates") {
        return Response.json(
          { ...manifest, ...update },
          { headers: { "content-type": "application/expo+json", "expo-protocol-version": "1", "expo-sfv-version": "0" } },
        );
      }
      if (url.pathname.startsWith("/assets/")) {
        return Option.match(Option.fromUndefinedOr(assets.get(basename(url.pathname))), { onNone: notFound, onSome: (asset) => new Response(asset) });
      }
      if (url.pathname === "/device-check-in") {
        maybeRunningUpdate = pipe(
          readCheckIn(await request.json()).running.app.maybeUpdate,
          Option.map(({ id }) => id),
        );
        console.log(
          "fixture Android check-in",
          Option.getOrElse(maybeRunningUpdate, () => "embedded"),
        );
        return Response.json({ status: "recorded" });
      }
      if (url.pathname === "/install-links.json") return Response.json({ android: ABSENT });
      const maybePage = Option.fromUndefinedOr(pages.get(url.pathname));
      if (Option.isSome(maybePage)) return await maybePage.value(request);
      if (request.method !== "POST") return notFound();
      const maybeCall = getPosted(await request.json());
      if (Option.isSome(maybeSessionCheck) && Option.exists(maybeCall, (call) => pathOf(call) === "accounts:me")) {
        const { asked, answered } = maybeSessionCheck.value;
        server.timeout(request, 120);
        asked.resolve();
        await answered.promise;
      }
      if (Option.isSome(maybeHold) && maybeHold.value.http) {
        const { released } = maybeHold.value;
        server.timeout(request, 120);
        await released.promise;
      }
      if (Option.isNone(maybeCall)) return notFound();
      return Response.json({ ...(await answerPosted(maybeCall.value)), logLines: [] });
    },
    websocket: {
      open(socket) {
        sockets.add(socket);
      },
      close(socket) {
        sockets.delete(socket);
      },
      message(socket, raw) {
        receive(socket, readMessage(raw.toString()));
      },
    },
  });
  console.log("Android fixture PID", process.pid);
  // Keep the released graph as-is for the first launch. The second adds the four Skill writers choices and a sub-workflow.
  function configure(appearance: "dark" | "light") {
    const definition =
      appearance === "dark"
        ? graph
        : withAgentModels(
            {
              ...graph,
              steps: graph.steps.map((step) => (step.id === "acknowledge" ? { ...step, kind: "workflow" as const, workflow: { name: child.name } } : step)),
            },
            "skill-writers",
          );
    maybeRunningUpdate = Option.none();
    graphReads = activityReads = 0;
    answers.set("accounts:preferences", { appearance, tabStyle: "flat" });
    answers.set("workflowView:workflow", { graph: definition, version: "fixture" });
    answers.set("workflowView:activityRuntime", snapshot(definition));
  }
  /** Leaves the next session check unanswered, so the screen can be read while Jive waits for it. */
  function holdSessionCheck() {
    const check: SessionCheck = { asked: Promise.withResolvers<void>(), answered: Promise.withResolvers<void>() };
    maybeSessionCheck = Option.some(check);
    return {
      asked: check.asked.promise,
      answer() {
        maybeSessionCheck = Option.none();
        check.answered.resolve();
      },
    };
  }
  /** Leaves every live read unanswered, and every other call too with `http`, until released. */
  function holdAnswers({ http }: { readonly http: boolean }) {
    const hold: Hold = { http, asked: Promise.withResolvers<void>(), released: Promise.withResolvers<void>(), reads: [] };
    maybeHold = Option.some(hold);
    return {
      asked: hold.asked.promise,
      release() {
        maybeHold = Option.none();
        hold.released.resolve();
        for (const read of hold.reads) read();
      },
    };
  }
  /** Ends every connection without a goodbye, as a lost network does. */
  function dropConnections() {
    for (const socket of [...sockets]) socket.terminate();
  }
  /** Publishes a newer update, which the app restarts into the next time it comes to the front. */
  function offerUpdate() {
    update = updateNow();
  }
  return {
    server,
    /** What a function answers from now on, to live reads too. */
    answer: (path: string, value: unknown) => {
      answers.set(path, value);
    },
    updateId: () => update.id,
    configure,
    holdSessionCheck,
    holdAnswers,
    dropConnections,
    offerUpdate,
    setTokenSeconds: (seconds: number) => {
      tokenSeconds = seconds;
    },
    expiredTokens: () => expiredTokens,
    memberReads: () => memberReads,
    isRunningUpdate: () => Option.contains(maybeRunningUpdate, update.id),
    graphReads: () => graphReads,
    activityReads: () => activityReads,
  };
}
