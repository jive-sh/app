import { makeFunctionReference } from "convex/server";
import { v } from "convex/values";
import { Option } from "effect";
import { action, getBlock, getDeployment, getRole, internalQuery, mutation, query } from "./functions";

const receipt = {
  package: "jive-connector-jira",
  version: "0.2.2",
  commit: "a1b2c3d".padEnd(40, "0"),
  repository: "fixture-org/fixture-org-organization",
};

export const add = action({
  args: { package: v.string(), sessionToken: v.optional(v.string()) },
  handler: async (ctx, args) => {
    if (!Option.contains(await getRole(ctx, Option.fromUndefinedOr(args.sessionToken)), "owner"))
      return { status: "refused", reason: "Only an owner can add a connector." };
    if (args.package !== receipt.package) return { status: "refused", reason: "Unknown package." };
    return { status: "committed", ...receipt };
  },
});

export const additions = query({
  args: { sessionToken: v.optional(v.string()) },
  handler: async (ctx, args) => {
    if (Option.isNone(await getRole(ctx, Option.fromUndefinedOr(args.sessionToken)))) return { status: "refused", reason: "Members only." };
    const deployments = Option.toArray(await getDeployment(ctx));
    return {
      status: "read",
      additions: deployments.map(({ _creationTime, deployed }) => ({
        ...receipt,
        kind: "connector",
        addedBy: "account-of-owner",
        addedAt: _creationTime,
        deployed,
      })),
    };
  },
});

/** Whether a git host is connected, and why installing is blocked, if it is. */
export const writeAccessFixture = internalQuery({
  args: {},
  handler: async (ctx) => {
    const connected = Option.isSome(
      Option.fromNullOr(
        await ctx.db
          .query("connections")
          .withIndex("by_mount", (q) => q.eq("mount", "github"))
          .first(),
      ),
    );
    return { connected, blocked: Option.toArray(await getBlock(ctx)) };
  },
});
const writeAccess = makeFunctionReference<"query", Record<string, never>, { connected: boolean; blocked: Array<string> }>("dependencies:writeAccessFixture");

export const installAvailability = action({
  args: { sessionToken: v.optional(v.string()) },
  handler: async (ctx, args) => {
    if (!Option.contains(await getRole(ctx, Option.fromUndefinedOr(args.sessionToken)), "owner")) return { available: false, reason: "Owners only" };
    const { connected, blocked } = await ctx.runQuery(writeAccess, {});
    if (!connected) return { available: false, reason: "Needs a git-host account that can write to fixture-org/fixture-org-organization" };
    return blocked.length === 0 ? { available: true } : { available: false, reason: blocked.join() };
  },
});

/** Test control for the addition appearing in the live query and the pipeline installing the connector. */
export const publish = mutation({
  args: { deployed: v.boolean(), installBlocked: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const maybeRow = await getDeployment(ctx);
    if (Option.isNone(maybeRow)) await ctx.db.insert("dependencyDeployments", args);
    else await ctx.db.patch(maybeRow.value._id, args);
  },
});
