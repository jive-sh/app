import { makeFunctionReference } from "convex/server";
import { v } from "convex/values";
import { Array as Arr, Option } from "effect";
import { ABSENT } from "../../../../src/testDoubles/absent";
import { action, getBlock, getDeployment, getRole, internalMutation, mutation, query } from "./functions";

/**
 * An organization's own server as `connectorSignIn.e2e.ts` stands one up: the connector functions the app's Connectors
 * flow calls (`connectors:groups`, `connectors:request`, `connectors:startSignIn`, `connectors:pollSignIn`,
 * `connectors:disconnect`), over one connector per account type, as jive-abstract-connector 0.10.0 lays them out: GitHub
 * and Cloudflare sign in by device code, DigitalOcean by a redirect, and Jira once its installation deploys. Each
 * connector offers a checkbox per resource type of each provider it implements, and a sign-in asks for exactly the
 * checked ones. Like an organization's, it reads who is calling from the synced session and lets only an owner sign
 * in or disconnect. `approve` stands in for the person approving the code at the outside system.
 */

interface Requested {
  readonly provider: string;
  readonly resourceType: string;
}
interface Offer extends Requested {
  readonly label: string;
  readonly grants: string;
}
interface FixtureConnector {
  readonly mount: string;
  readonly system: string;
  readonly connectorName: string;
  /** How it is signed in to. */
  readonly approval: "device-code" | "oauth-pkce";
  readonly code: string;
  readonly offers: ReadonlyArray<Offer>;
  /** The provider's resource types it lists. */
  readonly types: ReadonlyArray<Requested>;
}
const offer = (provider: string, resourceType: string, label: string, grants: string): Offer => ({ provider, resourceType, label, grants });
const withOffers = (connector: Omit<FixtureConnector, "types">): FixtureConnector => ({ ...connector, types: connector.offers });
const installed: ReadonlyArray<FixtureConnector> = [
  withOffers({
    mount: "github",
    system: "github",
    connectorName: "GitHub",
    approval: "device-code",
    code: "GHUB-1111",
    offers: [
      offer("git-host", "repository", "Repositories", "Read and write every repository the account can reach, including private ones."),
      offer("git-host", "organization", "Organizations", "Read the organizations the account belongs to and their members."),
      offer("static-site-host", "site", "Pages sites", "Publish the repositories' Pages sites."),
    ],
  }),
  withOffers({
    mount: "cloudflare",
    system: "cloudflare",
    connectorName: "Cloudflare",
    approval: "device-code",
    code: "CFLR-4444",
    offers: [
      offer("domain-host", "zone", "Zones", "Edit zones."),
      offer("domain-host", "dns-record", "DNS records", "Edit DNS records."),
      offer("backend-host", "server", "Servers", "Edit Workers scripts and D1 databases."),
      offer("backend-host", "deployment", "Deployments", "Deploy Workers versions."),
      offer("object-store", "bucket", "Buckets", "Read and write R2 buckets."),
    ],
  }),
  withOffers({
    mount: "digitalocean",
    system: "digitalocean",
    connectorName: "DigitalOcean",
    approval: "oauth-pkce",
    code: "",
    offers: [offer("compute", "worker", "Droplets", "Create and delete Droplets.")],
  }),
];
/**
 * Mounted without resource selection, as jive-sh's legacy GitHub connector is: it lists its provider's resource types but
 * offers none to check, and its sign-in asks for none.
 */
const legacyGitHub: FixtureConnector = {
  mount: "gitHostGithub",
  system: "github",
  connectorName: "GitHub",
  approval: "device-code",
  code: "LEGACY-2222",
  offers: [],
  types: [{ provider: "git-host", resourceType: "repository" }],
};
const jira = withOffers({
  mount: "jira",
  system: "jira",
  connectorName: "Jira",
  approval: "device-code",
  code: "JIRA-3333",
  offers: [offer("task-board", "board", "Boards", "Read and edit the site's boards and issues.")],
});
const connectors = [...installed, jira, legacyGitHub];
const getConnector = (mount: string) => Arr.findFirst(connectors, (one) => one.mount === mount);
const requestedResource = v.object({ provider: v.string(), resourceType: v.string() });

const githubOptions = [
  {
    id: "personal-account",
    label: "Personal account",
    description: "Use your personal account.",
    inputs: [],
    steps: [{ kind: "device-code" }, { kind: "done" }],
  },
  {
    id: "jive-app",
    label: "Jive GitHub App",
    description: "Install for an organization.",
    inputs: [{ name: "organization", input: { _tag: "FreeText" } }],
    steps: [{ kind: "device-code" }, { kind: "done" }],
  },
];

const MEMBERS_ONLY = "This organization's server answers only its members.";
const refused = (reason: string) => ({ status: "refused" as const, reason });
/** The connector's offers a request names, none when it names none or one the connector doesn't offer. */
const getOffers = (mount: string, requested: ReadonlyArray<Requested>): Option.Option<ReadonlyArray<Offer>> => {
  const offers = Option.match(getConnector(mount), { onNone: () => [], onSome: (connector) => connector.offers });
  const maybeChosen = Option.all(
    requested.map((asked) => Arr.findFirst(offers, ({ provider, resourceType }) => provider === asked.provider && resourceType === asked.resourceType)),
  );
  return Option.filter(maybeChosen, (chosen) => chosen.length > 0);
};

export const groups = query({
  args: { sessionToken: v.string() },
  handler: async (ctx, args) => {
    const role = Option.getOrThrowWith(await getRole(ctx, args.sessionToken), () => new Error(MEMBERS_ONLY));
    const connections = await ctx.db.query("connections").withIndex("by_creation_time").take(256);
    const maybeDeployment = await getDeployment(ctx);
    const available = [
      ...installed,
      ...(Option.exists(maybeDeployment, ({ deployed }) => deployed) ? [jira] : []),
      ...(connections.some(({ mount }) => mount === legacyGitHub.mount) ? [legacyGitHub] : []),
    ];
    const kinds = new Set(available.flatMap(({ types }) => types.map(({ provider }) => provider)));
    const categories = Array.from(kinds, (kind) => ({
      kind,
      name: kind,
      connectors: available
        .filter(({ types }) => types.some(({ provider }) => provider === kind))
        .map(({ mount, system, connectorName, approval, offers, types }) => ({
          mount,
          system,
          name: connectorName,
          connectHosts: ["app"],
          ...(mount === "github"
            ? { connect: ABSENT, connectOptions: githubOptions }
            : {
                connect: {
                  inputs: [],
                  steps: [{ kind: approval }, { kind: "done" }],
                  ...(mount === "cloudflare" ? { instructions: "Enable sensitive scopes." } : {}),
                },
              }),
          resourceTypes: types.filter(({ provider }) => provider === kind).map(({ resourceType }) => resourceType),
          offers: offers.map(({ provider, resourceType, label }) => ({
            provider,
            resourceType,
            label,
            description: label,
            permissions: [`${resourceType}:write`],
          })),
          connections: connections
            .filter((row) => row.mount === mount)
            .map(({ connectionId, accountName, enabled }) => ({ connectionId, accountName, resources: enabled })),
        })),
    }));
    return {
      canConnect: role === "owner",
      ...Option.match(await getBlock(ctx), { onNone: () => ({}), onSome: (installBlocked) => ({ installBlocked }) }),
      categories,
    };
  },
});

/** What the new credential could do, as the connector's `connection.request` answers it. */
export const request = query({
  args: {
    mount: v.string(),
    method: v.optional(v.string()),
    requested: v.array(requestedResource),
    sessionToken: v.string(),
  },
  handler: async (ctx, args) => {
    if (Option.isNone(await getRole(ctx, args.sessionToken))) throw new Error(MEMBERS_ONLY);
    const chosen = Option.getOrThrowWith(getOffers(args.mount, args.requested), () => new Error("This connector doesn't offer what was asked for."));
    const warning = chosen.map(({ grants }) => grants).join(" ");
    if (args.mount !== "github") return { warning };
    const maybeMethod = Option.fromUndefinedOr(args.method);
    if (Option.contains(maybeMethod, "jive-app")) return { warning: "Install the app. " + warning };
    if (!Option.contains(maybeMethod, "personal-account")) throw new Error("Choose the GitHub connection type.");
    return { warning };
  },
});

const record = makeFunctionReference<"mutation", { mount: string; requestId: string; requested: Array<Requested> }, unknown>("connectors:recordSignIn");
/** The connection an approved sign-in ended in, in a list that is empty before it is approved. */
const finish = makeFunctionReference<"mutation", { mount: string; requestId: string }, Array<string>>("connectors:finishSignIn");

export const recordSignIn = internalMutation({
  args: { mount: v.string(), requestId: v.string(), requested: v.array(requestedResource) },
  handler: async (ctx, args) => {
    await ctx.db.insert("signIns", { ...args, approved: false });
  },
});

/** An approved sign-in replaces the connector's connection, as a real one ends the earlier credential, keeping exactly what it asked for. */
export const finishSignIn = internalMutation({
  args: { mount: v.string(), requestId: v.string() },
  handler: async (ctx, args) => {
    const maybeRow = Option.fromNullOr(
      await ctx.db
        .query("signIns")
        .withIndex("by_request_id", (q) => q.eq("requestId", args.requestId))
        .unique(),
    );
    if (Option.isNone(maybeRow) || maybeRow.value.mount !== args.mount || !maybeRow.value.approved) return [];
    const { _id, requested } = maybeRow.value;
    await ctx.db.delete(_id);
    const maybeExisting = Option.fromNullOr(
      await ctx.db
        .query("connections")
        .withIndex("by_mount", (q) => q.eq("mount", args.mount))
        .first(),
    );
    if (Option.isSome(maybeExisting)) {
      await ctx.db.patch(maybeExisting.value._id, { enabled: requested });
      return [maybeExisting.value.connectionId];
    }
    const connectionId = `${args.mount}:connection-1`;
    await ctx.db.insert("connections", { mount: args.mount, connectionId, accountName: "fixture-org-bot", enabled: requested });
    return [connectionId];
  },
});

const waiting = ({ mount, code }: FixtureConnector, requestId: string) => ({
  status: "waiting" as const,
  requestId,
  step: {
    kind: "device-code" as const,
    userCode: code,
    verificationUrl: `https://example.com/${mount}/device`,
    expiresAt: Date.now() + 10 * 60_000,
    pollAfterMs: 250,
  },
});

export const startSignIn = action({
  args: {
    mount: v.string(),
    method: v.optional(v.string()),
    inputs: v.record(v.string(), v.string()),
    requested: v.array(requestedResource),
    sessionToken: v.string(),
  },
  handler: async (ctx, args) => {
    if (!Option.contains(await getRole(ctx, args.sessionToken), "owner")) return refused("Only an owner connects a connector.");
    const maybeConnector = getConnector(args.mount);
    if (Option.isNone(maybeConnector)) return refused("This organization has no such connector.");
    const connector = maybeConnector.value;
    if (connector.approval !== "device-code") return refused("This connector's sign-in is unavailable.");
    if (connector.offers.length === 0 && args.requested.length > 0) return refused("This connector does not offer resource selection.");
    if (connector.offers.length > 0 && Option.isNone(getOffers(args.mount, args.requested))) return refused("Choose resources this connector offers.");
    if (args.mount === "github") {
      const maybeMethod = Option.fromUndefinedOr(args.method);
      if (Option.contains(maybeMethod, "jive-app")) {
        if (!Option.contains(Option.fromUndefinedOr(args.inputs["organization"]), "fixture-org")) return refused("Wrong organization.");
      } else if (!Option.contains(maybeMethod, "personal-account") || Object.keys(args.inputs).length !== 0)
        return refused("Choose the GitHub connection type.");
    }
    const requestId = `request-${args.mount}-${Date.now()}`;
    await ctx.runMutation(record, { mount: args.mount, requestId, requested: args.requested });
    return waiting(connector, requestId);
  },
});

export const pollSignIn = action({
  args: { mount: v.string(), requestId: v.string(), sessionToken: v.string() },
  handler: async (ctx, args) => {
    if (!Option.contains(await getRole(ctx, args.sessionToken), "owner")) return refused("Only an owner connects a connector.");
    const maybeConnector = getConnector(args.mount);
    if (Option.isNone(maybeConnector)) return refused("This organization has no such connector.");
    return Option.match(Arr.head(await ctx.runMutation(finish, { mount: args.mount, requestId: args.requestId })), {
      onNone: () => waiting(maybeConnector.value, args.requestId),
      onSome: (connectionId) => ({ status: "completed" as const, step: { kind: "done" as const, connectionId } }),
    });
  },
});

export const disconnect = action({
  args: { connectionId: v.string(), sessionToken: v.string() },
  handler: async (ctx, args) => {
    if (!Option.contains(await getRole(ctx, args.sessionToken), "owner")) return refused("Only an owner disconnects a connector.");
    return { status: "disconnected" as const };
  },
});

/** The person approving the code at the outside system, for every waiting sign-in of `mount`. */
export const approve = mutation({
  args: { mount: v.string() },
  handler: async (ctx, args) => {
    const rows = await ctx.db
      .query("signIns")
      .withIndex("by_mount", (q) => q.eq("mount", args.mount))
      .take(256);
    for (const row of rows) await ctx.db.patch(row._id, { approved: true });
  },
});

/** A connection the organization already has, as the test sets one up before the page opens. */
export const connect = mutation({
  args: { mount: v.string(), accountName: v.string(), enabled: v.array(requestedResource) },
  handler: async (ctx, args) => {
    await ctx.db.insert("connections", { ...args, connectionId: `${args.mount}:connection-1` });
  },
});

/** Each sign-in started, with what it asked for, for the test to check what reached the server. */
export const started = query({
  args: {},
  handler: async (ctx) => (await ctx.db.query("signIns").withIndex("by_creation_time").take(256)).map(({ mount, requested }) => ({ mount, requested })),
});

/** The connections as the server holds them, for the test to check a replacement. */
export const held = query({
  args: {},
  handler: async (ctx) =>
    (await ctx.db.query("connections").withIndex("by_creation_time").take(256)).map(({ mount, connectionId, enabled }) => ({ mount, connectionId, enabled })),
});

export const syncSession = mutation({
  args: { sessionToken: v.string(), role: v.union(v.literal("owner"), v.literal("member")) },
  handler: async (ctx, args) => {
    await ctx.db.insert("syncedSessions", args);
  },
});

/** The anonymous backend keeps its database between runs, so each scenario starts with a clean fixture. */
export const reset = mutation({
  args: {},
  handler: async (ctx) => {
    for (const table of ["signIns", "connections", "dependencyDeployments", "repositories", "syncedSessions"] as const) {
      for (const row of await ctx.db.query(table).withIndex("by_creation_time").take(256)) await ctx.db.delete(row._id);
    }
  },
});

export const publishRepository = mutation({
  args: { id: v.string(), name: v.string(), defaultBranch: v.string() },
  handler: async (ctx, repository) => {
    await ctx.db.insert("repositories", repository);
  },
});

export const availableRepositories = query({
  args: {},
  handler: async (ctx) =>
    (await ctx.db.query("repositories").withIndex("by_creation_time").take(256)).map(({ id, name, defaultBranch }) => ({ id, name, defaultBranch })),
});
const listHeld = makeFunctionReference<"query", Record<string, never>, Array<{ connectionId: string }>>("connectors:held");
const listRepositories = makeFunctionReference<"query", Record<string, never>, Array<{ id: string; name: string; defaultBranch: string }>>(
  "connectors:availableRepositories",
);

export const repositoryChoices = action({
  args: {
    resource: v.string(),
    connection: v.string(),
    sessionToken: v.string(),
  },
  handler: async (ctx, args) => {
    if (!Option.contains(await getRole(ctx, args.sessionToken), "owner") || args.resource !== "infrastructureRepository") return refused("Not allowed");
    const connections = await ctx.runQuery(listHeld, {});
    if (!connections.some(({ connectionId }) => connectionId === args.connection)) return refused("Unknown connection");
    const repositories = await ctx.runQuery(listRepositories, {});
    return repositories.length === 0 ? refused("Repositories unavailable") : { status: "listed", repositories };
  },
});
