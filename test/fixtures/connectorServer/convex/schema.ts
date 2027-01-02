import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

const requested = v.array(v.object({ provider: v.string(), resourceType: v.string() }));

export default defineSchema({
  repositories: defineTable({ id: v.string(), name: v.string(), defaultBranch: v.string() }),
  signIns: defineTable({ mount: v.string(), requestId: v.string(), approved: v.boolean(), requested })
    .index("by_request_id", ["requestId"])
    .index("by_mount", ["mount"]),
  dependencyDeployments: defineTable({ deployed: v.boolean(), installBlocked: v.optional(v.string()) }),
  connections: defineTable({ mount: v.string(), connectionId: v.string(), accountName: v.string(), enabled: requested }).index("by_mount", ["mount"]),
  syncedSessions: defineTable({ sessionToken: v.string(), role: v.union(v.literal("owner"), v.literal("member")) }).index("by_session_token", ["sessionToken"]),
});
