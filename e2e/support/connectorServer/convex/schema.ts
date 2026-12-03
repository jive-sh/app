import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

export default defineSchema({
  signIns: defineTable({ mount: v.string(), requestId: v.string(), approved: v.boolean() }),
  dependencyDeployments: defineTable({ deployed: v.boolean(), installBlocked: v.optional(v.string()) }),
  connections: defineTable({ mount: v.string(), connectionId: v.string(), accountName: v.string() }),
});
