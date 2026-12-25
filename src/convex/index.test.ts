import { afterAll, beforeEach, expect, mock, test } from "bun:test";
import { api, convexUrl } from "@jive-sh/server-client";
import { Effect, Option, Queue, Stream } from "effect";
import { ConvexError, makeFunctionReference, type Value } from "./functions";
import { LiveRead } from "./liveRead";
import { Answer, type LiveServer } from "./liveServer";

/** The app's own assembly, with the phone's storage and Jive's server played here. */

const keystore = new Map<string, string>();
await mock.module("expo-secure-store", () => ({
  getItemAsync: async (key: string) => Option.getOrNull(Option.fromUndefinedOr(keystore.get(key))),
  setItemAsync: async (key: string, value: string) => { keystore.set(key, value); },
  deleteItemAsync: async (key: string) => { keystore.delete(key); },
}));
await mock.module("react-native-passkeys", () => ({}));
await mock.module("react-native", () => ({
  Platform: { OS: "android" }, AppState: { currentState: "active", addEventListener: () => ({ remove() {} }) }, Linking: { openURL: async () => {} },
}));

/** Files by path, spelled as Android's module spells addresses: a folder's ends in a slash, and "=" is escaped. */
const files = new Map<string, string>();
const spell = (path: string) => "file:///" + path.split("/").map(encodeURIComponent).join("/");
class FakeFile {
  readonly path: string;
  constructor(...parts: ReadonlyArray<string | { readonly path: string }>) {
    this.path = parts.map((part) => typeof part === "string" ? part : part.path).join("/").replace(/\/+/g, "/").replace(/\/$/, "");
  }
  get uri() { return spell(this.path); }
  get exists() { return files.has(this.path); }
  textSync() { return files.get(this.path); }
  create() { files.set(this.path, ""); }
  writeSync(value: string) { files.set(this.path, value); }
  delete() { files.delete(this.path); }
}
class FakeDirectory extends FakeFile {
  override get uri() { return spell(this.path) + "/"; }
  override get exists() { return [...files.keys()].some((path) => path.startsWith(this.path + "/")); }
  override delete() { for (const path of [...files.keys()]) if (path.startsWith(this.path + "/")) files.delete(path); }
  list() {
    const children = new Map<string, FakeFile>();
    for (const path of files.keys()) {
      if (!path.startsWith(this.path + "/")) continue;
      const [name = "", ...below] = path.slice(this.path.length + 1).split("/");
      children.set(name, below.length > 0 ? new FakeDirectory(this, name) : new FakeFile(this, name));
    }
    return [...children.values()];
  }
}
await mock.module("expo-file-system", () => ({ File: FakeFile, Directory: FakeDirectory, Paths: { cache: new FakeDirectory("cache") } }));

const { accessTokenFor, liveData } = await import(".");
const { endSession, rememberSession } = await import("../sessionState");
const { isOrganizationRefused } = await import("../problem");

/** What `organizations:accessToken` answers next. */
let refusal = Option.none<string>();
const realFetch = globalThis.fetch;
globalThis.fetch = Object.assign(async (input: Parameters<typeof fetch>[0]) => {
  if (!String(input).startsWith(convexUrl)) throw new Error("Only Jive's server is played here");
  return Response.json(Option.match(refusal, {
    onNone: () => ({ status: "success", value: { token: "signed", expiresAt: Date.now() + 600_000 }, logLines: [] }),
    onSome: (reason) => ({ status: "error", errorMessage: reason, errorData: reason, logLines: [] }),
  }));
}, { preconnect: () => {} });
afterAll(() => { globalThis.fetch = realFetch; });

const SESSION = "session-token";
const owner = { username: "alice", createdAt: 1 };
const workflows = makeFunctionReference<"query">("workflowView:list");
const run = <A>(generator: () => Effect.fn.Return<A>) => Effect.runSync(Effect.gen(generator));

/** A server that says what a test tells it to. */
function play(name: string) {
  const followers = new Set<(answer: Answer) => void>();
  const server: LiveServer = {
    name,
    answers: () => Stream.callback((queue) => Effect.acquireRelease(
      Effect.sync(() => {
        const give = (answer: Answer) => { Queue.offerUnsafe(queue, answer); };
        followers.add(give);
        return give;
      }),
      (give) => Effect.sync(() => { followers.delete(give); }),
    )),
  };
  return { server, give: async (answer: Answer) => { for (const give of followers) give(answer); await Bun.sleep(10); } };
}
const follow = async (played: ReturnType<typeof play>, query: typeof workflows, data: Value) => {
  const read = run(() => liveData.query({ server: played.server, query, args: { sessionToken: SESSION }, cache: true }));
  read.subscribe(() => {});
  await Bun.sleep(5);
  await played.give(Answer.Answered({ data }));
  return read;
};
const filesOf = (organization: string) => [...files.keys()].filter((path) => path.includes("organization=3A" + organization + "/"));
const listing = (...names: ReadonlyArray<string>) => names.map((name) => ({ name, codeRepositories: [] }));

beforeEach(async () => {
  await endSession(SESSION);
  refusal = Option.none();
  await rememberSession(SESSION, Date.now() + 3_600_000);
  run(() => liveData.openSession({ token: SESSION, owner }));
});

test("an organization a live list no longer names loses its copies, and the others keep theirs", async () => {
  const [jive, left, kept] = [play("jive"), play("organization:left"), play("organization:kept")];
  const list = await follow(jive, api.organizations.list, listing("left", "kept"));
  const [leftRead, keptRead] = [await follow(left, workflows, ["of left"]), await follow(kept, workflows, ["of kept"])];
  expect([filesOf("left").length, filesOf("kept").length]).toEqual([1, 1]);

  await jive.give(Answer.Answered({ data: listing("kept") }));
  expect(list.read()._tag).toBe("Live");
  expect(leftRead.read()).toEqual(LiveRead.Loading());
  expect(keptRead.read()).toEqual(LiveRead.Live({ data: ["of kept"] }));
  expect([filesOf("left").length, filesOf("kept").length]).toEqual([0, 1]);
});

test("a list like the saved one still deletes what an earlier launch left behind", async () => {
  const jive = play("jive");
  await follow(jive, api.organizations.list, listing("kept"));
  // Saved by a launch before this one, which nothing has read since.
  const [folder = ""] = [...files.keys()].filter((path) => path.includes("organizations=3Alist")).map((path) => path.split("/jive/")[0]);
  files.set(folder + "/organization=3Aleft/workflowView=3Alist/=7B=7D", "{}");
  await jive.give(Answer.Answered({ data: listing("kept") }));
  expect(filesOf("left")).toEqual([]);
});

test("a list that is saved, failed or out of reach deletes nothing", async () => {
  const [jive, left] = [play("jive"), play("organization:left")];
  const list = await follow(jive, api.organizations.list, listing("left"));
  await follow(left, workflows, ["of left"]);
  await jive.give(Answer.Interrupted());
  expect(list.read()._tag).toBe("Saved");
  await jive.give(Answer.Unavailable({ error: new Error("Offline") }));
  await jive.give(Answer.Failed({ error: new Error("Broken") }));
  expect(list.read()._tag).toBe("Failed");
  expect(filesOf("left").length).toBe(1);
});

test("a saved list shown at launch deletes nothing before the server answers", async () => {
  const [jive, left] = [play("jive"), play("organization:left")];
  await follow(jive, api.organizations.list, listing());
  await follow(left, workflows, ["of left"]);
  const launched = play("jive");
  const list = run(() => liveData.query({ server: launched.server, query: api.organizations.list, args: { sessionToken: SESSION }, cache: true }));
  list.subscribe(() => {});
  await Bun.sleep(10);
  expect(list.read()).toEqual(LiveRead.Saved({ data: [] }));
  expect(filesOf("left").length).toBe(1);
});

test("a refusal the webview hears of deletes the organization's copies, and being out of reach doesn't", async () => {
  const played = play("organization:refusing");
  const read = await follow(played, workflows, ["of refusing"]);
  const address = { organization: "refusing", url: "https://happy-animal-123.convex.cloud" };
  expect((await accessTokenFor(address))._tag).toBe("Granted");
  refusal = Option.some("This organization's server can't be reached with Jive yet.");
  expect((await accessTokenFor(address))._tag).toBe("Unreachable");
  expect(filesOf("refusing").length).toBe(1);
  refusal = Option.some("This organization is unavailable to this account.");
  expect((await accessTokenFor(address))._tag).toBe("Refused");
  expect(filesOf("refusing")).toEqual([]);
  expect(read.read()).toEqual(LiveRead.Loading());
});

test("only a refusal of the account counts as one", () => {
  const says = (reason: string) => isOrganizationRefused(new ConvexError(reason));
  expect(says("This organization is unavailable to this account.")).toBe(true);
  expect(says("The session token opens no live session. Sign in again.")).toBe(true);
  expect(says("This organization's server can't be reached with Jive yet.")).toBe(false);
  expect(isOrganizationRefused(new Error("Server Error"))).toBe(false);
});
