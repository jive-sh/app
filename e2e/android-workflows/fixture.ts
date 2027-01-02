import { createHash, randomUUID } from "node:crypto";
import { basename, extname, join } from "node:path";
import { activityFinishedOf, activityOfGraph, finishedActivityRuntime, type WorkflowGraph } from "@jive-sh/workflow-platform";
import { Array as Arr, Option, pipe, Schema } from "effect";
import { deriveOrgSessionToken } from "../../src/convex/orgSessionToken";
import { today } from "../../src/reviews/skillRefinement";
import { ABSENT } from "../../src/testDoubles/absent";
import { Graph } from "../../src/workflowDiagram/graph";
import { activityNowOf } from "../support/activityReads";
import { readMessage, type Message, type Query } from "../support/convexMessages";
import { log } from "../support/log";
import { NO_STATS, stepRunsAt } from "../support/stepAnswers";
import { memberModels } from "../support/workflowModels";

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
const expectedSession = deriveOrgSessionToken("android-workflows-fixture", "jive-sh");
const onePage = (page: ReadonlyArray<unknown>) => ({ page, isDone: true, continueCursor: "" });
/** The agent step whose panel the check reads, with a task running in it. */
const INSPECTED = "answer";
const drafting = { id: "task-2", step: INSPECTED, title: "Explain the first step", since: now - 2 * 60_000 };
const budgets = { agents: { inUse: 1, limit: 1 }, cpu: { inUse: 0, limit: 1 } };
const figures = { lines: [], steps: [{ step: INSPECTED, tasks: 1 }], ends: [], budgets };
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
      running: [drafting],
      queued: [],
      arrivals: [drafting.since, ignored.queuedAt],
      ...Option.match(Option.fromUndefinedOr(definition.modelGroups), { onNone: () => ({}), onSome: () => ({ modelGroups: memberModels(definition) }) }),
      attempts: [{ ...ignored, edge: entry.id, step: "decide" }],
      completions: [{ ...ignored, end: "ignored" }],
    },
    { localCounts: "available" },
  );
}
/** The reads of a workflow's activity. The light launch's server is from before the first two, and the dark one's plays without the last. */
const ACTIVITY_READS: ReadonlyArray<string> = ["workflowView:activityNow", "workflowView:activityFinished", "workflowView:activityRuntime"];
/** Those that say which tasks run now. */
const TASK_READS: ReadonlySet<string> = new Set(["workflowView:activityNow", "workflowView:activityRuntime"]);
const comment = { createdAt: now - 3_600_000, reactions: [] };
const QUESTION = "Should a reply name its sources?";
const REPLY = "It links each one where it is used.";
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
        registered: { version: "fixture", queued: 0, inSteps: 1, ends: [], budgets },
      },
    ],
    "workflowView:counts": figures,
    "workflowView:tasksAt": onePage([]),
    "workflowView:stepStats": NO_STATS,
    "workflowView:stepRuns": onePage([]),
    "workflowView:task": ABSENT,
    "workflowView:workflowPause": false,
    "workflowView:spendingLimit": { limit: ABSENT, reading: ABSENT, failedSince: ABSENT, holds: false },
    "workflows:requirements": [],
    "proposals:list": [],
    "proposals:get": ABSENT,
    "workflowComments:list": [
      {
        element: "step:" + INSPECTED,
        conversations: [
          {
            conversation: "comment-1",
            comments: [
              { ...comment, id: "comment-1", text: QUESTION, author: { kind: "person", account: "android-fixture" } },
              { ...comment, id: "comment-2", text: REPLY, author: { kind: "agent", agent: "helper" } },
            ],
          },
        ],
      },
    ],
  }),
);
const childAnswers = new Map<string, unknown>(
  Object.entries({
    "workflowView:workflow": { graph: child, version: "fixture" },
    "workflowView:activityRuntime": childSnapshot,
    "workflowView:counts": { ...figures, steps: [] },
    "workflowComments:list": [],
  }),
);
const draftSpend = { fresh: 1200, cacheWrite: 0, cacheRead: 8000, output: 600, costUsd: 0.12 };
const inspectedAnswers = new Map<string, unknown>(
  Object.entries({
    "workflowView:tasksAt": onePage([
      { task: drafting.id, fields: {}, enteredAt: drafting.since, note: "Reading the conversation", run: { worker: "example-worker", call: 1 } },
    ]),
    "workflowView:stepStats": {
      ...NO_STATS,
      calls: 2,
      running: 1,
      tasks: 2,
      endStates: [{ endState: "drafted", runs: 1 }],
      wallSeconds: 60,
      perTask: { wallSeconds: { median: 60, p90: 60 } },
      spend: draftSpend,
    },
    "workflowView:stepRuns": onePage(stepRunsAt({ now, endState: "drafted", spend: draftSpend, transcript: "draft-reply.log" })),
  }),
);
/** What the step's comments say, and what its panel makes of the answers above: its task, figures, finished run and transcript. */
export const INSPECTED_TEXTS = {
  comments: [QUESTION, REPLY],
  panel: [
    "Step: Draft a reply",
    "1 task in this step",
    "Last note: Reading the conversation",
    "9,800 tokens (9,200 in, 600 out)",
    "task-1, try 1",
    "Transcript (draft-reply.log)",
  ],
};

const timestamp = (value: number) => {
  const bytes = Buffer.alloc(8);
  bytes.writeUInt32LE(value);
  return bytes.toString("base64");
};
const version = () => ({ querySet: 0, identity: 0, ts: timestamp(0) });

type Call = Pick<Query, "udfPath" | "args">;
type Result = { readonly status: "success"; readonly value: unknown } | { readonly status: "error"; readonly errorMessage: string };
const pathOf = ({ udfPath }: Pick<Call, "udfPath">) => udfPath.replace(".js:", ":");
const inspected = Schema.Struct({ step: Schema.Literal(INSPECTED) });
/** The answers about one workflow or step, which come before those that hold for all. */
const answersAbout = [
  { isAsked: Schema.is(Schema.Struct({ workflow: Schema.Literal(child.name) })), own: childAnswers },
  { isAsked: Schema.is(Schema.Union([inspected, Schema.Struct({ place: inspected })])), own: inspectedAnswers },
];
const readSessionTokenArg = Schema.decodeUnknownOption(Schema.Struct({ sessionToken: Schema.String }));
const hasOrgSessionToken = (args: ReadonlyArray<unknown>): boolean =>
  pipe(
    Arr.head(args),
    Option.flatMap(readSessionTokenArg),
    Option.exists(({ sessionToken }) => sessionToken === expectedSession),
  );

const resolve = (call: Call, source: string): Result => {
  const path = pathOf(call);
  log(source, path);
  const maybeOwn = Arr.findFirst(answersAbout, ({ isAsked, own }) => own.has(path) && call.args.slice(0, 1).some((args) => isAsked(args)));
  if (Option.isSome(maybeOwn)) return { status: "success", value: maybeOwn.value.own.get(path) };
  if (answers.has(path)) return { status: "success", value: answers.get(path) };
  // All that Convex says in production of a read the server lacks.
  if (ACTIVITY_READS.includes(path)) return { status: "error", errorMessage: "[Request ID: fixture] Server Error" };
  return { status: "error", errorMessage: "No Android fixture answer for " + path };
};

/** What a check-in says of the update that runs, none for the code the app was built with, and of its last update check. */
const readCheckIn = Schema.decodeUnknownSync(
  Schema.Struct({
    running: Schema.Struct({
      app: Schema.Struct({
        maybeUpdate: Schema.OptionFromOptionalKey(Schema.Struct({ id: Schema.String })),
        maybeUpdateCheck: Schema.OptionFromOptionalKey(Schema.String),
      }).pipe(Schema.encodeKeys({ maybeUpdate: "update", maybeUpdateCheck: "updateCheck" })),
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
}

/** What another test plays beside the workflows: pages of a website, and functions that answer what they are called with. */
interface Played {
  readonly pages: ReadonlyMap<string, (request: Request) => Promise<Response>>;
  readonly functions: ReadonlyMap<string, (args: unknown) => Promise<unknown>>;
}
const NOTHING_MORE: Played = { pages: new Map(), functions: new Map() };

export function startFixture({ pages, functions }: Played = NOTHING_MORE) {
  let maybeRunningUpdate = Option.none<string>();
  let maybeLastCheck = Option.none<string>();
  let graphReads = 0;
  let activityReads = 0;
  let connections = 0;
  let maybeSessionCheck = Option.none<SessionCheck>();
  let memberReads = 0;
  const sockets = new Set<Bun.ServerWebSocket<SocketState>>();
  let maybeHold = Option.none<Hold>();

  /** Changes what one query of a socket shows. */
  const answerQuery = (query: Query, state: SocketState): object => {
    const { queryId } = query;
    const metadata = { queryId, journal: ABSENT, logLines: [] };
    const path = pathOf(query);
    if (/^(connectors|workflowView|workflows|proposals|workflowComments):/.test(path) && !hasOrgSessionToken(query.args)) {
      return {
        type: "QueryFailed",
        ...metadata,
        errorMessage: "Missing organization token",
      };
    }
    if (path === "workflowView:workflow") graphReads++;
    if (path === "workflowView:list") memberReads++;
    const result = resolve(query, "socket " + state.id);
    if (TASK_READS.has(path) && result.status === "success") activityReads++;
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
    if (packet.type === "Authenticate") {
      return send({
        type: "AuthError",
        error: "Use session arguments",
        baseVersion: packet.baseVersion,
        authUpdateAttempted: true,
      });
    } else if (packet.type === "ModifyQuerySet") {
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
    log("HTTP", pathOf(call));
    return { status: "success", value: await maybePlayed.value(Option.getOrElse(Arr.head(call.args), () => ({}))) };
  };

  const server = Bun.serve<SocketState>({
    hostname: "127.0.0.1",
    port: 8765,
    async fetch(request, server) {
      const url = new URL(request.url);
      if (
        url.pathname.endsWith("/sync") &&
        server.upgrade(request, {
          data: { id: ++connections, version: version(), counter: 0 },
        })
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
        const { maybeUpdate, maybeUpdateCheck } = readCheckIn(await request.json()).running.app;
        maybeRunningUpdate = Option.map(maybeUpdate, ({ id }) => id);
        maybeLastCheck = maybeUpdateCheck;
        log(
          "fixture Android check-in",
          Option.getOrElse(maybeRunningUpdate, () => "embedded"),
          Option.getOrElse(maybeLastCheck, () => "not checked"),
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
      if (pathOf(maybeCall.value).startsWith("keys:") && (request.headers.has("authorization") || !hasOrgSessionToken(maybeCall.value.args))) {
        return Response.json(
          {
            status: "error",
            errorMessage: "Expected the organization's session argument only",
          },
          { status: 401 },
        );
      }
      return Response.json({
        ...(await answerPosted(maybeCall.value)),
        logLines: [],
      });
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
  log("Android fixture PID", process.pid);
  // Keep the released graph as-is for the first launch. The second has a sub-workflow, on a server from before the newer reads.
  function configure(appearance: "dark" | "light") {
    const definition =
      appearance === "dark"
        ? graph
        : {
            ...graph,
            steps: graph.steps.map((step) => (step.id === "acknowledge" ? { ...step, kind: "workflow" as const, workflow: { name: child.name } } : step)),
          };
    maybeRunningUpdate = Option.none();
    maybeLastCheck = Option.none();
    graphReads = activityReads = 0;
    answers.set("accounts:preferences", { appearance, tabStyle: "flat" });
    answers.set("workflowView:workflow", { graph: definition, version: "fixture" });
    const whole = snapshot(definition);
    for (const read of ACTIVITY_READS) answers.delete(read);
    if (appearance === "light") answers.set("workflowView:activityRuntime", whole);
    else {
      answers.set("workflowView:activityNow", activityNowOf(whole));
      answers.set("workflowView:activityFinished", activityFinishedOf(whole));
    }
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
  /** Publishes a newer update, which the app downloads the next time it comes to the front. */
  function offerUpdate() {
    update = updateNow();
    maybeLastCheck = Option.none();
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
    memberReads: () => memberReads,
    isRunningUpdate: () => Option.contains(maybeRunningUpdate, update.id),
    /** Whether the app last said that an update it downloaded waits. */
    isUpdateWaiting: () => Option.exists(maybeLastCheck, (outcome) => outcome.startsWith("waiting:")),
    graphReads: () => graphReads,
    activityReads: () => activityReads,
  };
}
