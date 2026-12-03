import { actionGeneric, internalMutationGeneric, makeFunctionReference, mutationGeneric, queryGeneric } from "convex/server";
import { v } from "convex/values";

/**
 * An organization's own server as `connectorSignIn.test.ts` stands one up: the connector functions the app's Connectors
 * flow calls (`connectors:groups`, `connectors:startSignIn`, `connectors:pollSignIn`, `connectors:disconnect`), over two
 * GitHub sign-ins by device code and one redirect sign-in. Like an organization's, it reads who is calling from the token
 * it verified and lets only an owner sign in or disconnect. `approve` stands in for the person approving the code at the
 * outside system.
 */

const deviceCode = { inputs: [], steps: [{ kind: "device-code" }, { kind: "done" }] };
const installed = [
  { kind: "git-host", name: "Git host", mount: "gitHostGithub", system: "github", connectorName: "GitHub", resourceTypes: ["repository"], connect: deviceCode, code: "GHUB-1111" },
  { kind: "static-site-host", name: "Static site host", mount: "staticSiteHostGithubPages", system: "github-pages", connectorName: "GitHub Pages", resourceTypes: ["site"], connect: deviceCode, code: "PAGE-2222" },
  { kind: "compute", name: "Compute", mount: "computeDigitalOcean", system: "digitalocean", connectorName: "DigitalOcean", resourceTypes: ["worker"], connect: { inputs: [], steps: [{ kind: "oauth-pkce" }, { kind: "done" }] }, code: "" },
] as const;
const jira = {
  kind: "task-board", name: "Task board", mount: "taskBoardJira", system: "jira",
  connectorName: "Jira", resourceTypes: ["board"], connect: deviceCode, code: "JIRA-3333",
};
const devices = [...installed, jira];

type Identity = Record<string, unknown> | null;
const roleOf = (identity: Identity) => identity?.["role"] === "owner" || identity?.["role"] === "member" ? identity["role"] : null;
const refused = (reason: string) => ({ status: "refused" as const, reason });

export const groups = queryGeneric({
  args: {},
  handler: async (ctx) => {
    const role = roleOf(await ctx.auth.getUserIdentity());
    if (role === null) throw new Error("This organization's server answers only its members.");
    const connections = await ctx.db.query("connections").collect();
    const deployment = await ctx.db.query("dependencyDeployments").unique();
    const available = deployment?.deployed ? devices : installed;
    return {
      canConnect: role === "owner",
      ...(deployment?.installBlocked === undefined ? {} : { installBlocked: deployment.installBlocked }),
      categories: available.map(({ kind, name, mount, system, connectorName, resourceTypes, connect }) => ({
        kind, name,
        connectors: [{
          mount, system, name: connectorName, connectHosts: ["app"], connect, resourceTypes,
          connections: connections.filter((row) => row.mount === mount).map((row) => ({
            connectionId: row.connectionId, accountName: row.accountName,
            resources: mount === "gitHostGithub" ? [{ type: "repository", id: "repository-1", name: "fixture-org/fixture-org-organization" }] : [],
          })),
        }],
      })),
    };
  },
});

const record = makeFunctionReference<"mutation", { mount: string; requestId: string }, null>("connectors:recordSignIn");
const finish = makeFunctionReference<"mutation", { mount: string; requestId: string }, { connectionId: string } | null>("connectors:finishSignIn");

export const recordSignIn = internalMutationGeneric({
  args: { mount: v.string(), requestId: v.string() },
  handler: async (ctx, args) => {
    await ctx.db.insert("signIns", { ...args, approved: false });
    return null;
  },
});

export const finishSignIn = internalMutationGeneric({
  args: { mount: v.string(), requestId: v.string() },
  handler: async (ctx, args) => {
    const row = await ctx.db.query("signIns").filter((q) => q.eq(q.field("requestId"), args.requestId)).unique();
    if (row === null || row.mount !== args.mount || !row.approved) return null;
    const existing = (await ctx.db.query("connections").collect()).filter(({ mount }) => mount === args.mount);
    const connectionId = `${args.mount}:connection-${existing.length + 1}`;
    await ctx.db.delete(row._id);
    await ctx.db.insert("connections", { mount: args.mount, connectionId, accountName: existing.length === 0 ? "fixture-org-bot" : "fixture-org-alternate" });
    return { connectionId };
  },
});

const waiting = (mount: string, requestId: string) => {
  const connector = devices.find((one) => one.mount === mount)!;
  return { status: "waiting" as const, requestId, step: {
    kind: "device-code" as const, userCode: connector.code, verificationUrl: `https://example.com/${mount}/device`,
    expiresAt: Date.now() + 10 * 60_000, pollAfterMs: 250,
  } };
};

export const startSignIn = actionGeneric({
  args: { mount: v.string(), inputs: v.record(v.string(), v.string()) },
  handler: async (ctx, args) => {
    if (roleOf(await ctx.auth.getUserIdentity()) !== "owner") return refused("Only an owner connects a connector.");
    const connector = devices.find((one) => one.mount === args.mount);
    if (connector === undefined) return refused("This organization has no such connector.");
    if (connector.connect.steps[0].kind !== "device-code") return refused("This connector's sign-in is unavailable.");
    const requestId = `request-${args.mount}-${Date.now()}`;
    await ctx.runMutation(record, { mount: args.mount, requestId });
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

/** Who has started a sign-in, for the test to check what reached the server. */
export const started = queryGeneric({
  args: {},
  handler: async (ctx) => (await ctx.db.query("signIns").collect()).map(({ mount }) => mount),
});

/** The anonymous backend keeps its database between runs, so each scenario starts with a clean fixture. */
export const reset = mutationGeneric({
  args: {},
  handler: async (ctx) => {
    for (const table of ["signIns", "connections", "dependencyDeployments"]) {
      for (const row of await ctx.db.query(table).collect()) await ctx.db.delete(row._id);
    }
    return null;
  },
});
