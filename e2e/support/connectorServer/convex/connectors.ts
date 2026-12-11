import { actionGeneric, internalMutationGeneric, makeFunctionReference, mutationGeneric, queryGeneric } from "convex/server";
import { v } from "convex/values";

/**
 * An organization's own server as `connectorSignIn.test.ts` stands one up: the connector functions the app's Connectors
 * flow calls (`connectors:groups`, `connectors:request`, `connectors:startSignIn`, `connectors:pollSignIn`,
 * `connectors:disconnect`), over one connector per account type, as jive-abstract-connector 0.10.0 lays them out: GitHub
 * and Cloudflare sign in by device code, DigitalOcean by a redirect, and Jira once its installation deploys. Each
 * connector offers a checkbox per resource type of each provider it implements, and a sign-in asks for exactly the
 * checked ones. Like an organization's, it reads who is calling from the token it verified and lets only an owner sign
 * in or disconnect. `approve` stands in for the person approving the code at the outside system.
 */

type Offer = { readonly provider: string; readonly resourceType: string; readonly label: string; readonly grants: string };
const offer = (provider: string, resourceType: string, label: string, grants: string): Offer => ({ provider, resourceType, label, grants });
const deviceCode = { inputs: [], steps: [{ kind: "device-code" }, { kind: "done" }] };
const installed = [
  { mount: "github", system: "github", connectorName: "GitHub", connect: deviceCode, code: "GHUB-1111", offers: [
    offer("git-host", "repository", "Repositories", "Read and write every repository the account can reach, including private ones."),
    offer("git-host", "organization", "Organizations", "Read the organizations the account belongs to and their members."),
    offer("static-site-host", "site", "Pages sites", "Publish the repositories' Pages sites."),
  ] },
  { mount: "cloudflare", system: "cloudflare", connectorName: "Cloudflare", connect: deviceCode, code: "CFLR-4444", offers: [
    offer("domain-host", "zone", "Zones", "Edit zones."),
    offer("domain-host", "dns-record", "DNS records", "Edit DNS records."),
    offer("backend-host", "server", "Servers", "Edit Workers scripts and D1 databases."),
    offer("backend-host", "deployment", "Deployments", "Deploy Workers versions."),
    offer("object-store", "bucket", "Buckets", "Read and write R2 buckets."),
  ] },
  { mount: "digitalocean", system: "digitalocean", connectorName: "DigitalOcean", connect: { inputs: [], steps: [{ kind: "oauth-pkce" }, { kind: "done" }] }, code: "", offers: [
    offer("compute", "worker", "Droplets", "Create and delete Droplets."),
  ] },
] as const;
/**
 * Mounted without resource selection, as jive-sh's legacy GitHub connector is: it lists its provider's resource types but
 * offers none to check, and its sign-in asks for none.
 */
const legacyGitHub = { mount: "gitHostGithub", system: "github", connectorName: "GitHub", connect: deviceCode, code: "LEGACY-2222",
  offers: [] as ReadonlyArray<Offer>, types: [{ provider: "git-host", resourceType: "repository" }] };
const jira = { mount: "jira", system: "jira", connectorName: "Jira", connect: deviceCode, code: "JIRA-3333", offers: [
  offer("task-board", "board", "Boards", "Read and edit the site's boards and issues."),
] };
const connectors = [...installed, jira, legacyGitHub];
const requestedResource = v.object({ provider: v.string(), resourceType: v.string() });
type Requested = ReadonlyArray<{ readonly provider: string; readonly resourceType: string }>;

type Identity = Record<string, unknown> | null;
const roleOf = (identity: Identity) => identity?.["role"] === "owner" || identity?.["role"] === "member" ? identity["role"] : null;
const refused = (reason: string) => ({ status: "refused" as const, reason });
/** The connector's offers a request names, or undefined when it names none or one the connector doesn't offer. */
const offersOf = (mount: string, requested: Requested) => {
  const connector = connectors.find((one) => one.mount === mount);
  const chosen = requested.map((asked) => connector?.offers.find(({ provider, resourceType }) => provider === asked.provider && resourceType === asked.resourceType));
  return chosen.length === 0 || chosen.some((one) => one === undefined) ? undefined : chosen as ReadonlyArray<Offer>;
};

export const groups = queryGeneric({
  args: {},
  handler: async (ctx) => {
    const role = roleOf(await ctx.auth.getUserIdentity());
    if (role === null) throw new Error("This organization's server answers only its members.");
    const connections = await ctx.db.query("connections").collect();
    const deployment = await ctx.db.query("dependencyDeployments").unique();
    const available = [
      ...installed,
      ...(deployment?.deployed ? [jira] : []),
      ...(connections.some(({ mount }) => mount === legacyGitHub.mount) ? [legacyGitHub] : []),
    ];
    const categories = new Map<string, { kind: string; name: string; connectors: Array<unknown> }>();
    for (const connector of available) {
      const { mount, system, connectorName, connect, offers } = connector;
      const types: ReadonlyArray<{ readonly provider: string; readonly resourceType: string }> = "types" in connector ? connector.types : offers;
      for (const kind of new Set(types.map(({ provider }) => provider))) {
        const category = categories.get(kind) ?? { kind, name: kind, connectors: [] };
        categories.set(kind, category);
        category.connectors.push({
          mount, system, name: connectorName, connectHosts: ["app"], connect,
          resourceTypes: types.filter(({ provider }) => provider === kind).map(({ resourceType }) => resourceType),
          offers: offers.map(({ provider, resourceType, label }) => ({ provider, resourceType, label, description: label, permissions: [`${resourceType}:write`] })),
          connections: connections.filter((row) => row.mount === mount).map((row) => ({
            connectionId: row.connectionId, accountName: row.accountName, resources: row.enabled,
          })),
        });
      }
    }
    return {
      canConnect: role === "owner",
      ...(deployment?.installBlocked === undefined ? {} : { installBlocked: deployment.installBlocked }),
      categories: [...categories.values()],
    };
  },
});

/** What the new credential could do, as the connector's `connection.request` answers it. */
export const request = queryGeneric({
  args: { mount: v.string(), requested: v.array(requestedResource) },
  handler: async (ctx, args) => {
    if (roleOf(await ctx.auth.getUserIdentity()) === null) throw new Error("This organization's server answers only its members.");
    const chosen = offersOf(args.mount, args.requested);
    if (chosen === undefined) throw new Error("This connector doesn't offer what was asked for.");
    return { warning: chosen.map(({ grants }) => grants).join(" ") };
  },
});

const record = makeFunctionReference<"mutation", { mount: string; requestId: string; requested: Requested }, null>("connectors:recordSignIn");
const finish = makeFunctionReference<"mutation", { mount: string; requestId: string }, { connectionId: string } | null>("connectors:finishSignIn");

export const recordSignIn = internalMutationGeneric({
  args: { mount: v.string(), requestId: v.string(), requested: v.array(requestedResource) },
  handler: async (ctx, args) => {
    await ctx.db.insert("signIns", { ...args, approved: false });
    return null;
  },
});

/** An approved sign-in replaces the connector's connection, as a real one ends the earlier credential, keeping exactly what it asked for. */
export const finishSignIn = internalMutationGeneric({
  args: { mount: v.string(), requestId: v.string() },
  handler: async (ctx, args) => {
    const row = await ctx.db.query("signIns").filter((q) => q.eq(q.field("requestId"), args.requestId)).unique();
    if (row === null || row.mount !== args.mount || !row.approved) return null;
    await ctx.db.delete(row._id);
    const existing = (await ctx.db.query("connections").collect()).find(({ mount }) => mount === args.mount);
    if (existing !== undefined) {
      await ctx.db.patch(existing._id, { enabled: row.requested });
      return { connectionId: existing.connectionId };
    }
    const connectionId = `${args.mount}:connection-1`;
    await ctx.db.insert("connections", { mount: args.mount, connectionId, accountName: "fixture-org-bot", enabled: row.requested });
    return { connectionId };
  },
});

const waiting = (mount: string, requestId: string) => {
  const connector = connectors.find((one) => one.mount === mount)!;
  return { status: "waiting" as const, requestId, step: {
    kind: "device-code" as const, userCode: connector.code, verificationUrl: `https://example.com/${mount}/device`,
    expiresAt: Date.now() + 10 * 60_000, pollAfterMs: 250,
  } };
};

export const startSignIn = actionGeneric({
  args: { mount: v.string(), inputs: v.record(v.string(), v.string()), requested: v.array(requestedResource) },
  handler: async (ctx, args) => {
    if (roleOf(await ctx.auth.getUserIdentity()) !== "owner") return refused("Only an owner connects a connector.");
    const connector = connectors.find((one) => one.mount === args.mount);
    if (connector === undefined) return refused("This organization has no such connector.");
    if (connector.connect.steps[0].kind !== "device-code") return refused("This connector's sign-in is unavailable.");
    if (connector.offers.length === 0 && args.requested.length > 0) return refused("This connector does not offer resource selection.");
    if (connector.offers.length > 0 && offersOf(args.mount, args.requested) === undefined) return refused("Choose resources this connector offers.");
    const requestId = `request-${args.mount}-${Date.now()}`;
    await ctx.runMutation(record, { mount: args.mount, requestId, requested: args.requested });
    return waiting(args.mount, requestId);
  },
});

export const pollSignIn = actionGeneric({
  args: { mount: v.string(), requestId: v.string() },
  handler: async (ctx, args) => {
    if (roleOf(await ctx.auth.getUserIdentity()) !== "owner") return refused("Only an owner connects a connector.");
    const finished = await ctx.runMutation(finish, args);
    return finished === null ? waiting(args.mount, args.requestId) : { status: "completed" as const, step: { kind: "done" as const, connectionId: finished.connectionId } };
  },
});

export const disconnect = actionGeneric({
  args: { connectionId: v.string() },
  handler: async (ctx) => {
    if (roleOf(await ctx.auth.getUserIdentity()) !== "owner") return refused("Only an owner disconnects a connector.");
    return { status: "disconnected" as const };
  },
});

/** The person approving the code at the outside system, for every waiting sign-in of `mount`. */
export const approve = mutationGeneric({
  args: { mount: v.string() },
  handler: async (ctx, args) => {
    for (const row of await ctx.db.query("signIns").collect()) if (row.mount === args.mount) await ctx.db.patch(row._id, { approved: true });
    return null;
  },
});

/** A connection the organization already has, as the test sets one up before the page opens. */
export const connect = mutationGeneric({
  args: { mount: v.string(), accountName: v.string(), enabled: v.array(requestedResource) },
  handler: async (ctx, args) => {
    await ctx.db.insert("connections", { ...args, connectionId: `${args.mount}:connection-1` });
    return null;
  },
});

/** Each sign-in started, with what it asked for, for the test to check what reached the server. */
export const started = queryGeneric({
  args: {},
  handler: async (ctx) => (await ctx.db.query("signIns").collect()).map(({ mount, requested }) => ({ mount, requested })),
});

/** The connections as the server holds them, for the test to check a replacement. */
export const held = queryGeneric({
  args: {},
  handler: async (ctx) => (await ctx.db.query("connections").collect()).map(({ mount, connectionId, enabled }) => ({ mount, connectionId, enabled })),
});

/** The anonymous backend keeps its database between runs, so each scenario starts with a clean fixture. */
export const reset = mutationGeneric({
  args: {},
  handler: async (ctx) => {
    for (const table of ["signIns", "connections", "dependencyDeployments", "repositories"]) {
      for (const row of await ctx.db.query(table).collect()) await ctx.db.delete(row._id);
    }
    return null;
  },
});

export const publishRepository = mutationGeneric({
  args: { id: v.string(), name: v.string(), defaultBranch: v.string() },
  handler: async (ctx, repository) => { await ctx.db.insert("repositories", repository); return null; },
});

export const availableRepositories = queryGeneric({
  args: {},
  handler: async (ctx) => (await ctx.db.query("repositories").collect()).map(({ id, name, defaultBranch }) => ({ id, name, defaultBranch })),
});

export const repositoryChoices = actionGeneric({
  args: { resource: v.string(), connection: v.string() },
  handler: async (ctx, args) => {
    if (roleOf(await ctx.auth.getUserIdentity()) !== "owner" || args.resource !== "infrastructureRepository") return refused("Not allowed");
    const connections = await ctx.runQuery(makeFunctionReference<"query">("connectors:held"), {});
    if (!connections.some((account: { connectionId: string }) => account.connectionId === args.connection)) return refused("Unknown connection");
    const repositories = await ctx.runQuery(makeFunctionReference<"query">("connectors:availableRepositories"), {});
    return repositories.length === 0 ? refused("Repositories unavailable") : { status: "listed", repositories };
  },
});
