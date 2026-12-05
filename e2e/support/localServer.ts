import { deployment } from "@jive-sh/server-client";
import type { MeasuredUsage } from "../../src/organizationReads";
import type { Workflows } from "../../src/organizationWorkflowsData";
import { Deferred, Effect, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { localConvexEnvironment, runToCompletion } from "./process";

/**
 * `@jive-sh/server` on an anonymous local Convex backend (no Convex account), at the commit the installed
 * `@jive-sh/server-client` was generated from, so the website is tested against the server version it calls in
 * production. The source is cloned into this package's gitignored `.e2e/` folder.
 */

const SERVER_REPOSITORY = "https://github.com/jive-sh/server.git";
const SCRATCH_DIR = resolve(import.meta.dir, "../../.e2e");
const SERVER_DIR = resolve(SCRATCH_DIR, "server");

/** The fake Management API's team, and what it was asked: each project created with the deployments in it. */
export const FAKE_TEAM = 4242;
export const fakeProjects = new Map<string, { readonly id: number; readonly deployments: Array<{ readonly name: string; readonly deploymentType: string; readonly deploymentUrl: string; readonly kind: string; readonly region: string; readonly reference: string; readonly isDefault: boolean }> }>();
const FAKE_TEAM_TOKEN = "fake-team-token";

/** Convex's Management API as `organizations:create` calls it, on this machine: no test creates anything in Convex. */
const serveFakeManagementApi = Effect.acquireRelease(
  Effect.sync(() => Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      if (request.headers.get("authorization") !== `Bearer ${FAKE_TEAM_TOKEN}`) return new Response("", { status: 401 });
      const { pathname } = new URL(request.url);
      const body = request.method === "POST" ? await request.json() as { projectName?: string; type?: string; region?: string; reference?: string; isDefault?: boolean } : {};
      const byId = (id: string) => [...fakeProjects.values()].find((project) => project.id === Number(id));
      if (pathname === "/token_details") return Response.json({ type: "teamToken", teamId: FAKE_TEAM });
      const created = /^\/teams\/4242\/create_project$/.test(pathname);
      const found = /^\/teams\/4242\/projects\/([^/]+)$/.exec(pathname);
      const listed = /^\/projects\/(\d+)\/list_deployments$/.exec(pathname);
      const deployed = /^\/projects\/(\d+)\/create_deployment$/.exec(pathname);
      if (created) {
        const project = { id: 1000 + fakeProjects.size, deployments: [] };
        fakeProjects.set(body["projectName"]!, project);
        return Response.json({ id: project.id, slug: body["projectName"] });
      }
      if (found !== null) {
        const slug = decodeURIComponent(found[1]!);
        const project = fakeProjects.get(slug);
        return project === undefined ? new Response("null", { status: 404 }) : Response.json({ id: project.id, slug });
      }
      if (listed !== null) return Response.json(byId(listed[1]!)?.deployments ?? []);
      if (deployed !== null) {
        const deployment = { name: `fake-otter-${deployed[1]}`, deploymentType: body["type"]!, deploymentUrl: `https://fake-otter-${deployed[1]}.convex.cloud`, kind: "cloud", region: body["region"]!, reference: body.reference!, isDefault: body.isDefault === true };
        byId(deployed[1]!)!.deployments.push(deployment);
        return Response.json(deployment);
      }
      return new Response("null", { status: 404 });
    },
  })),
  (fake) => Effect.promise(() => fake.stop(true)),
);

export interface LocalServer {
  /** The local backend's Convex URL, which stands in for the client's `convexUrl`. */
  readonly url: string;
  /** Where the local backend serves HTTP actions, such as `POST /sign-in-requests`, which `jive-daemon` calls. */
  readonly siteUrl: string;
}

const checkOutServerSource = Effect.fn(function* () {
  if (!existsSync(SERVER_DIR)) {
    yield* runToCompletion({ command: "git", args: ["clone", "--quiet", SERVER_REPOSITORY, SERVER_DIR], cwd: SCRATCH_DIR });
  }
  yield* runToCompletion({ command: "git", args: ["fetch", "--quiet", "origin"], cwd: SERVER_DIR });
  yield* runToCompletion({ command: "git", args: ["checkout", "--quiet", "--force", deployment.sourceCommitSha], cwd: SERVER_DIR });
  yield* runToCompletion({ command: "bun", args: ["install", "--frozen-lockfile"], cwd: SERVER_DIR });
});

/**
 * The URLs `.env.local` names, refusing anything but an anonymous backend on this machine, so no test writes
 * elsewhere.
 */
function localDeploymentUrls(): Effect.Effect<LocalServer, string> {
  const envLocal = readFileSync(resolve(SERVER_DIR, ".env.local"), "utf8");
  const deploymentName = envLocal.match(/^CONVEX_DEPLOYMENT=(.*)$/m)?.[1]?.trim() ?? "(none)";
  const url = envLocal.match(/^CONVEX_URL=(.*)$/m)?.[1]?.trim() ?? "(none)";
  const siteUrl = envLocal.match(/^CONVEX_SITE_URL=(.*)$/m)?.[1]?.trim() ?? "(none)";
  return deploymentName.startsWith("anonymous:") && url.startsWith("http://127.0.0.1:") && siteUrl.startsWith("http://127.0.0.1:")
    ? Effect.succeed({ url, siteUrl })
    : Effect.fail(`refusing to run against ${deploymentName} at ${url} and ${siteUrl}: this test only acts on an anonymous local deployment`);
}

/** A JWKS of one fresh RS256 key as a data URI: the server refuses to push while `GITHUB_ACTIONS_JWKS` is unset. */
const githubActionsJwks = Effect.fn(function* () {
  const pair = yield* Effect.promise(() => crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]));
  const publicJwk = yield* Effect.promise(() => crypto.subtle.exportKey("jwk", pair.publicKey));
  const jwks = JSON.stringify({ keys: [{ ...publicJwk, kid: "e2e", alg: "RS256", use: "sig" }] });
  return `data:text/plain;charset=utf-8;base64,${Buffer.from(jwks).toString("base64")}`;
});

/**
 * Starts the server for a website served at `websiteDomain` (`localhost:<port>`), which becomes the passkey relying
 * party, and keeps `convex dev` running until the scope closes.
 */
export const startLocalServer = Effect.fn(function* (input: { readonly websiteDomain: string }) {
  yield* checkOutServerSource();
  const convex = (args: ReadonlyArray<string>) => runToCompletion({ command: "bunx", args: ["convex", ...args], cwd: SERVER_DIR });
  yield* convex(["init"]);
  yield* localDeploymentUrls();
  // Where a request's address is looked up: a fake on this machine answering in ipinfo.is's shape, so no address leaves it.
  const ipLocation = yield* Effect.acquireRelease(
    Effect.sync(() => Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: () => Response.json({ city: "Toronto", region: "Ontario", country: { short_name: "CA", long_name: "Canada" }, latitude: 43.70011, longitude: -79.4163 }),
    })),
    (fake) => Effect.sync(() => fake.stop(true)),
  );
  const managementApi = yield* serveFakeManagementApi;
  const environment = {
    CONVEX_MANAGEMENT_API_URL: `http://127.0.0.1:${managementApi.port}`,
    CONVEX_TEAM_ACCESS_TOKEN: FAKE_TEAM_TOKEN,
    CONVEX_TEAM_ID: String(FAKE_TEAM),
    IP_LOCATION_URL: `http://127.0.0.1:${ipLocation.port}`,
    GITHUB_ACTIONS_JWKS: yield* githubActionsJwks(),
    WEBSITE_DOMAIN: input.websiteDomain,
    CONNECTION_KEY: `1:${btoa(String.fromCharCode(...new Uint8Array(32).fill(9)))}`,
  };
  for (const [name, value] of Object.entries(environment)) yield* convex(["env", "set", name, value]);

  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const devServer = yield* Effect.acquireRelease(
    spawner.spawn(ChildProcess.make("bunx", ["convex", "dev", "--tail-logs", "disable", "--typecheck", "disable"], {
      cwd: SERVER_DIR, env: localConvexEnvironment, extendEnv: false, stdin: "ignore",
    })),
    // SIGINT lets convex dev stop its local backend; killing it harder would orphan the backend.
    (handle) => Effect.ignore(handle.kill({ killSignal: "SIGINT" })),
  );
  yield* Effect.logInfo(`convex dev started, pid ${devServer.pid}`);
  const ready = yield* Deferred.make<void>();
  let printed = "";
  yield* Effect.forkScoped(Stream.runForEach(Stream.decodeText(devServer.all), (chunk) => {
    printed += chunk;
    return /Convex functions ready/.test(printed) ? Deferred.succeed(ready, undefined) : Effect.void;
  }));
  yield* Effect.timeoutOrElse(Deferred.await(ready), {
    duration: "4 minutes",
    orElse: () => Effect.fail(`convex dev did not get ready:\n${printed}`),
  });
  return yield* localDeploymentUrls();
});

/**
 * Registers an organization and one GitHub repository on the local backend the way a deploy's after-deploy step does
 * (`seed:organizationWithRepository`), for the Organizations tab to show.
 */
export const seedOrganization = Effect.fn(function* (input: { readonly username: string; readonly organizationName: string; readonly repository: { readonly repositoryId: string; readonly repositoryOwnerId: string; readonly owner: string; readonly name: string } }) {
  const { username, ...seed } = input;
  const printed = yield* runToCompletion({ command: "bunx", args: ["convex", "run", "seed:organizationWithRepository", JSON.stringify(seed)], cwd: SERVER_DIR });
  const { organizationId } = JSON.parse(printed.slice(printed.indexOf("{"), printed.lastIndexOf("}") + 1));
  const accountId = yield* fixtureAccountId(username);
  yield* runToCompletion({ command: "bunx", args: ["convex", "run", "organizationMemberships:set", JSON.stringify({ organizationId, accountId, role: "owner" })], cwd: SERVER_DIR });
});

interface AccountRow {
  readonly _id: string;
  /** What it was given at sign-up. */
  readonly username: string;
  readonly chosenUsername?: string;
}

/** What the server shows an account as. */
const shownAs = (row: AccountRow): string => row.chosenUsername ?? row.username;

/** Every row of the local backend's `accounts` table, oldest first. */
const accountRows = Effect.fn(function* () {
  const printed = yield* runToCompletion({ command: "bunx", args: ["convex", "data", "accounts", "--format", "jsonArray", "--order", "asc", "--limit", "1000"], cwd: SERVER_DIR });
  return JSON.parse(printed.slice(printed.indexOf("["), printed.lastIndexOf("]") + 1)) as ReadonlyArray<AccountRow>;
});

const fixtureAccountId = Effect.fn(function* (username: string) {
  const account = (yield* accountRows()).find((row) => shownAs(row) === username);
  if (account === undefined) return yield* Effect.fail("Fixture account missing");
  return account._id;
});

/** An organization with its Convex server, as `organizations:create` records one, without calling Convex. */
export const seedOrganizationWithServer = Effect.fn(function* (input: { readonly username: string; readonly name: string; readonly convexServer: { readonly hosting: "managed"; readonly url: string; readonly team: number } | { readonly hosting: "selfHosted"; readonly url: string } }) {
  const { username, ...seed } = input;
  const createdByAccountId = yield* fixtureAccountId(username);
  yield* runToCompletion({ command: "bunx", args: ["convex", "run", "organizations:insert", JSON.stringify({ ...seed, createdByAccountId })], cwd: SERVER_DIR });
});

/** Gives an account on the local backend a second passkey, which nothing here can use, for one to be removed. */
export const addPasskeyRow = Effect.fn(function* (input: { readonly username: string }) {
  const account = (yield* accountRows()).find((row) => shownAs(row) === input.username);
  if (account === undefined) return yield* Effect.fail(`no account named ${input.username}`);
  const file = resolve(SCRATCH_DIR, "passkeys.jsonl");
  yield* Effect.promise(() => Bun.write(file, JSON.stringify({ accountId: account._id, credentialId: `e2e-${crypto.randomUUID()}`, publicKey: "pQECAyYgASFYIA", createdAt: Date.now(), name: "Old phone" })));
  yield* runToCompletion({ command: "bunx", args: ["convex", "import", "--table", "passkeys", "--append", "--yes", "--format", "jsonLines", file], cwd: SERVER_DIR });
});

/**
 * Gives an account on the local backend the `admin` platform role, which lets it create organizations. No function
 * grants it (a deploy gives it once on production), so the test writes the row as a deployment admin.
 */
export const grantPlatformAdmin = Effect.fn(function* (input: { readonly username: string }) {
  const rows = yield* accountRows();
  if (!rows.some((row) => shownAs(row) === input.username)) return yield* Effect.fail(`no account named ${input.username}`);
  const file = resolve(SCRATCH_DIR, "accounts.jsonl");
  yield* Effect.promise(() => Bun.write(file, rows.map((row) => JSON.stringify(shownAs(row) === input.username ? { ...row, platformRole: "admin" } : row)).join("\n")));
  yield* runToCompletion({ command: "bunx", args: ["convex", "import", "--table", "accounts", "--replace", "--yes", "--format", "jsonLines", file], cwd: SERVER_DIR });
});

type OrganizationSample =
  | { readonly kind: "billing"; readonly value: MeasuredUsage | { readonly status: "unavailable" } }
  | { readonly kind: "workflows"; readonly value: Workflows };

/** Deliver a provider sample to the same anonymous backend the browser subscribes to. */
export const publishOrganizationSample = Effect.fn(function* ({ name, sample }: {
  readonly name: string;
  readonly sample: OrganizationSample;
}) {
  yield* localDeploymentUrls();
  const printed = yield* runToCompletion({ command: "bunx", args: ["convex", "data", "organizations", "--format", "jsonArray", "--limit", "1000"], cwd: SERVER_DIR });
  const rows = JSON.parse(printed.slice(printed.indexOf("["), printed.lastIndexOf("]") + 1)) as ReadonlyArray<{
    readonly _id: string;
    readonly name: string;
    readonly convexServer?: { readonly hosting: string; readonly url: string; readonly team?: number };
  }>;
  const organization = rows.find((row) => row.name === name);
  const target = organization?.convexServer;
  if (organization === undefined || target?.hosting !== "managed" || target.team === undefined) {
    return yield* Effect.fail("Managed snapshot fixture missing for " + name);
  }

  const sampledAt = Date.now();
  const date = new Date(sampledAt);
  const month = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1);
  const reading = { ...sample, organizationId: organization._id, target: { url: target.url, team: target.team }, sampledAt,
    ...(sample.kind === "billing" ? { month } : {}) };
  yield* runToCompletion({ command: "bunx", args: ["convex", "run", "organizationSnapshots:publish", JSON.stringify({ reading })], cwd: SERVER_DIR });
});
