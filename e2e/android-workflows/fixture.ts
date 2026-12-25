import { createHash, randomUUID } from "node:crypto";
import { activityOfGraph, activityRuntime, type WorkflowGraph } from "@jive-sh/workflow-platform";
import { today } from "../../src/reviews/skillRefinement";
import { memberModels, withAgentModels } from "../support/workflowModels";
import { basename, extname, join } from "node:path";

const origin = "http://127.0.0.1:8765";
const workspace = ".e2e/android-workflows";
const updateDirectory = join(workspace, "update");
const graph: WorkflowGraph = await Bun.file(join(workspace, "comment-answering.json")).json();
const appConfig = await Bun.file("app.json").json();
const metadata = (await Bun.file(join(updateDirectory, "metadata.json")).json()).fileMetadata.android;
const assets = new Map<string, ReturnType<typeof Bun.file>>();
const assetFor = async (path: string, fileExtension: string, contentType: string) => {
  const asset = Bun.file(join(updateDirectory, path));
  const key = basename(path, extname(path));
  assets.set(key, asset);
  const hash = createHash("sha256").update(await asset.bytes()).digest("base64url");
  return { key, url: origin + "/assets/" + key, hash, fileExtension, contentType };
};
const launchAsset = await assetFor(metadata.bundle, ".hbc", "application/javascript");
const contentTypes: Record<string, string> = {
  html: "text/html", js: "application/javascript", css: "text/css",
  png: "image/png", jpg: "image/jpeg", json: "application/json", ttf: "font/ttf",
};
// Every update offered runs the same code. Its id and time make it a newer one.
const updateNow = () => ({ id: randomUUID(), createdAt: new Date().toISOString() });
let update = updateNow();
const manifest = {
  runtimeVersion: appConfig.expo.version,
  launchAsset,
  assets: await Promise.all(metadata.assets.map(({ path, ext }: { path: string; ext: string }) =>
    assetFor(path, "." + ext, contentTypes[ext] ?? "application/octet-stream"))),
  metadata: {}, extra: {},
};

const now = Date.now();
const claims = Buffer.from(JSON.stringify({ iat: Math.floor(now / 1000), exp: Math.floor(now / 1000) + 600 })).toString("base64url");
const token = "eyJhbGciOiJub25lIn0." + claims + ".";
const budget = { inUse: 0, limit: 1 };
const budgets = { agents: budget, cpu: budget };
const figures = { lines: [], steps: [], ends: [], budgets };
/** Opened from the acknowledge step in light mode. */
const child: WorkflowGraph = { ...today, name: "postAcknowledgement" };
const childSnapshot = activityRuntime({
  asOf: now, workflow: activityOfGraph(child), running: [], queued: [], arrivals: [], attempts: [], completions: [],
}, { metrics: "finished" });
function snapshot(definition: WorkflowGraph) {
  const workflow = activityOfGraph(definition);
  const entry = workflow.edges.find(edge => edge.from === "task" && edge.to === "decide");
  if (!entry) throw new Error("commentAnswering has no task input for Decide");
  const ignored = { taskId: "not-for-agent", runId: "first", queuedAt: now - 4000, startedAt: now - 3000, endedAt: now - 1000 };
  return activityRuntime({
    asOf: now, workflow, running: [], queued: [], arrivals: [ignored.queuedAt],
    ...(definition.modelGroups ? { modelGroups: memberModels(definition) } : {}),
    attempts: [{ ...ignored, edge: entry.id, step: "decide" }],
    completions: [{ ...ignored, end: "ignored" }],
  }, { metrics: "finished" });
}
const answers: Record<string, unknown> = {
  "accounts:me": { username: "android-fixture", createdAt: now, passkeys: [] },
  "linkedDevices:list": { activeWithinMs: 300000, devices: [] },
  "sessions:renew": { username: "android-fixture", sessionExpiresAt: now + 3600000 },
  "organizations:list": [{ name: "jive-sh", codeRepositories: [], convexServer: { hosting: "managed", url: origin } }],
  "organizations:accessToken": { token, expiresAt: now + 600000 },
  "connectors:groups": { canConnect: false, categories: [] },
  "workflowView:list": [{
    name: graph.name, usesAgents: true, usesCode: true,
    registered: { version: "fixture", queued: 0, inSteps: 0, ends: [], budgets },
  }],
  "workflowView:counts": figures,
  "workflowView:stepStats": { calls: 0, running: 0, failed: 0, tasks: 0, endStates: [], filesWritten: 0, perTask: { wallSeconds: { median: 0 } } },
  "workflowView:stepRuns": { page: [], isDone: true, continueCursor: "" },
  "workflowView:workflowPause": false,
  "workflowView:spendingLimit": { limit: null, reading: null, failedSince: null, holds: false },
  "workflows:requirements": [], "proposals:list": [], "proposals:get": null, "workflowComments:list": [],
};

const timestamp = (value: number) => {
  const bytes = Buffer.alloc(8);
  bytes.writeUInt32LE(value);
  return bytes.toString("base64");
};
const version = () => ({ querySet: 0, identity: 0, ts: timestamp(0) });
type Version = ReturnType<typeof version>;
type Args = readonly [{ readonly workflow?: string }?];
type Query = { type: "Add" | "Remove"; queryId: number; udfPath: string; args?: Args };
type Packet =
  | { type: "Authenticate"; baseVersion: number; tokenType: string; value?: string }
  | { type: "ModifyQuerySet"; newVersion: number; modifications: Query[] }
  | { type: "Action" | "Mutation"; requestId: number; udfPath: string }
  | { type: "Connect" };

const childAnswers: Record<string, unknown> = {
  "workflowView:workflow": { graph: child, version: "fixture" }, "workflowView:activityRuntime": childSnapshot,
};

const resolve = ({ udfPath, source, args }: { udfPath: string; source: string; args?: Args | undefined }) => {
  const path = udfPath.replace(".js:", ":");
  console.log(source, path);
  if (args?.[0]?.workflow === child.name && Object.hasOwn(childAnswers, path)) return { status: "success", value: childAnswers[path], logLines: [] };
  return Object.hasOwn(answers, path)
    ? { status: "success", value: answers[path], logLines: [] }
    : { status: "error", errorMessage: "No Android fixture answer for " + path, logLines: [] };
};

export function startFixture() {
  let runningUpdate: string | undefined;
  let graphReads = 0;
  let activityReads = 0;
  let connections = 0;
  let sessionCheck: { asked: PromiseWithResolvers<void>; answered: PromiseWithResolvers<void> } | undefined;
  const server = Bun.serve<{ id: number; version: Version; counter: number; member: boolean }>({
    hostname: "127.0.0.1",
    port: 8765,
    async fetch(request, server) {
      const url = new URL(request.url);
      if (url.pathname.endsWith("/sync") && server.upgrade(request, { data: { id: ++connections, version: version(), counter: 0, member: false } })) return;
      if (url.pathname === "/updates") {
        return Response.json({ ...manifest, ...update }, { headers: { "content-type": "application/expo+json", "expo-protocol-version": "1", "expo-sfv-version": "0" } });
      }
      if (url.pathname.startsWith("/assets/")) {
        const asset = assets.get(basename(url.pathname));
        return asset ? new Response(asset) : new Response(null, { status: 404 });
      }
      if (url.pathname === "/device-check-in") {
        const body = await request.json() as { running?: { app?: { update?: { id: string } } } };
        runningUpdate = body.running?.app?.update?.id;
        console.log("fixture Android check-in", runningUpdate ?? "embedded");
        return Response.json({ status: "recorded" });
      }
      if (url.pathname === "/install-links.json") return Response.json({ android: null });
      if (request.method === "POST") {
        const body = await request.json() as { path?: string; args?: Args };
        if (sessionCheck !== undefined && body.path?.replace(".js:", ":") === "accounts:me") {
          server.timeout(request, 120);
          sessionCheck.asked.resolve();
          await sessionCheck.answered.promise;
        }
        if (body.path !== undefined) return Response.json(resolve({ udfPath: body.path, source: "HTTP", args: body.args }));
      }
      return new Response(null, { status: 404 });
    },
    websocket: {
      message(socket, raw) {
        const packet = JSON.parse(raw.toString()) as Packet;
        const state = socket.data;
        const send = (value: object) => socket.send(JSON.stringify(value));
        const transition = (change: Partial<Version>, modifications: ReadonlyArray<object>) => {
          const startVersion = state.version;
          state.version = { ...startVersion, ...change, ts: timestamp(++state.counter) };
          send({ type: "Transition", startVersion, endVersion: state.version, modifications });
        };
        if (packet.type === "Authenticate") {
          state.member = packet.tokenType === "User" && packet.value === token;
          transition({ identity: packet.baseVersion + 1 }, []);
        } else if (packet.type === "ModifyQuerySet") {
          const modifications = packet.modifications.map((query) => {
            const { queryId } = query;
            if (query.type === "Remove") return { type: "QueryRemoved", queryId };
            if (query.udfPath.replace(".js:", ":") === "workflowView:workflow") graphReads++;
            if (query.udfPath.replace(".js:", ":") === "workflowView:activityRuntime") {
              if (!state.member) return { type: "QueryFailed", queryId, errorMessage: "Missing organization token", journal: null, logLines: [] };
              activityReads++;
            }
            const result = resolve({ udfPath: query.udfPath, source: "socket " + state.id, args: query.args });
            return result.status === "success"
              ? { type: "QueryUpdated", queryId, value: result.value, journal: null, logLines: [] }
              : { type: "QueryFailed", queryId, errorMessage: result.errorMessage, journal: null, logLines: [] };
          });
          transition({ querySet: packet.newVersion }, modifications);
        } else if (packet.type === "Action" || packet.type === "Mutation") {
          const result = resolve({ udfPath: packet.udfPath, source: "socket " + state.id });
          const action = packet.type === "Action";
          const ts = timestamp(state.counter + 1);
          send({
            type: action ? "ActionResponse" : "MutationResponse", requestId: packet.requestId,
            success: result.status === "success", result: result.status === "success" ? result.value : result.errorMessage,
            logLines: [], ...(action ? {} : { ts }),
          });
          if (!action) transition({}, []);
        }
      },
    },
  });
  console.log("Android fixture PID", process.pid);
  // Keep the released graph as-is for the first launch. The second adds the v4 model declarations and a sub-workflow.
  function configure(appearance: "dark" | "light") {
    const definition = appearance === "dark" ? graph : withAgentModels({
      ...graph,
      steps: graph.steps.map(step => step.id === "acknowledge" ? { ...step, kind: "workflow" as const, workflow: { name: child.name } } : step),
    });
    runningUpdate = undefined;
    graphReads = activityReads = 0;
    answers["accounts:preferences"] = { appearance, tabStyle: "flat" };
    answers["workflowView:workflow"] = { graph: definition, version: "fixture" };
    answers["workflowView:activityRuntime"] = snapshot(definition);
  }
  /** Leaves the next session check unanswered, so the screen can be read while Jive waits for it. */
  function holdSessionCheck() {
    const check = { asked: Promise.withResolvers<void>(), answered: Promise.withResolvers<void>() };
    sessionCheck = check;
    return {
      asked: check.asked.promise,
      answer() {
        sessionCheck = undefined;
        check.answered.resolve();
      },
    };
  }
  /** Publishes a newer update, which the app restarts into the next time it comes to the front. */
  function offerUpdate() {
    update = updateNow();
  }
  return { server, updateId: () => update.id, configure, holdSessionCheck, offerUpdate, isRunningUpdate: () => runningUpdate === update.id, graphReads: () => graphReads, activityReads: () => activityReads };
}
