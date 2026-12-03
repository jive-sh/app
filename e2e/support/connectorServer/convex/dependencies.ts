import { actionGeneric, mutationGeneric, queryGeneric } from "convex/server";
import { v } from "convex/values";

const receipt = {
  package: "jive-connector-task-board-jira",
  version: "0.2.2",
  commit: "a1b2c3d".padEnd(40, "0"),
  repository: "fixture-org/fixture-org-organization",
};

export const add = actionGeneric({
  args: { package: v.string() },
  handler: async (ctx, args) => {
    const identity = await ctx.auth.getUserIdentity();
    if (identity?.["role"] !== "owner") return { status: "refused", reason: "Only an owner can add a connector." };
    if (args.package !== receipt.package) return { status: "refused", reason: "Unknown package." };
    return { status: "committed", ...receipt };
  },
});

export const additions = queryGeneric({
  args: {},
  handler: async (ctx) => {
    const identity = await ctx.auth.getUserIdentity();
    if (identity === null) return { status: "refused", reason: "Members only." };
    const row = await ctx.db.query("dependencyDeployments").unique();
    return {
      status: "read",
      additions: row === null ? [] : [{
        ...receipt, kind: "connector", addedBy: "account-of-owner", addedAt: row._creationTime, deployed: row.deployed,
      }],
    };
  },
});

/** Test control for the addition appearing in the live query and the pipeline installing the connector. */
export const publish = mutationGeneric({
  args: { deployed: v.boolean() },
  handler: async (ctx, args) => {
    const row = await ctx.db.query("dependencyDeployments").unique();
    if (row === null) await ctx.db.insert("dependencyDeployments", args);
    else await ctx.db.patch(row._id, args);
    return null;
  },
});
