import {
  actionGeneric,
  internalMutationGeneric,
  internalQueryGeneric,
  makeFunctionReference,
  mutationGeneric,
  queryGeneric,
  type ActionBuilder,
  type DataModelFromSchemaDefinition,
  type GenericActionCtx,
  type GenericQueryCtx,
  type MutationBuilder,
  type QueryBuilder,
} from "convex/server";
import { v } from "convex/values";
import { Option } from "effect";
import type schema from "./schema";

/** Convex's function builders, which know this fixture's tables. A real server has these generated. */
type DataModel = DataModelFromSchemaDefinition<typeof schema>;
export const query: QueryBuilder<DataModel, "public"> = queryGeneric;
export const mutation: MutationBuilder<DataModel, "public"> = mutationGeneric;
export const action: ActionBuilder<DataModel, "public"> = actionGeneric;
export const internalQuery: QueryBuilder<DataModel, "internal"> = internalQueryGeneric;
export const internalMutation: MutationBuilder<DataModel, "internal"> = internalMutationGeneric;

export const sessionRole = internalQuery({
  args: { sessionToken: v.string() },
  handler: async (ctx, args) => {
    const maybeRow = Option.fromNullOr(
      await ctx.db
        .query("syncedSessions")
        .withIndex("by_session_token", (q) => q.eq("sessionToken", args.sessionToken))
        .unique(),
    );
    return Option.match(maybeRow, {
      onNone: () => ({ found: false as const }),
      onSome: ({ role }) => ({ found: true as const, role }),
    });
  },
});

const lookupSessionRole = makeFunctionReference<
  "query",
  { sessionToken: string },
  { readonly found: false } | { readonly found: true; readonly role: "owner" | "member" }
>("functions:sessionRole");

type RoleCtx = Pick<GenericQueryCtx<DataModel>, "db"> | Pick<GenericActionCtx<DataModel>, "runQuery">;

/** Only a session synced to this organization can authorize a call. */
export const getRole = async (ctx: RoleCtx, sessionToken: string): Promise<Option.Option<"owner" | "member">> => {
  if ("db" in ctx) {
    const maybeRow = Option.fromNullOr(
      await ctx.db
        .query("syncedSessions")
        .withIndex("by_session_token", (q) => q.eq("sessionToken", sessionToken))
        .unique(),
    );
    return Option.map(maybeRow, ({ role }) => role);
  }
  const answer = await ctx.runQuery(lookupSessionRole, { sessionToken });
  return answer.found ? Option.some(answer.role) : Option.none();
};

type Reader = Pick<GenericQueryCtx<DataModel>, "db">;
/** The one deployment a test described, none before it did. */
export const getDeployment = async ({ db }: Reader) => Option.fromNullOr(await db.query("dependencyDeployments").withIndex("by_creation_time").unique());
/** Why the deployment's installs are blocked, none when they aren't. */
export const getBlock = async (reader: Reader) =>
  Option.flatMap(await getDeployment(reader), (deployment) => Option.fromUndefinedOr(deployment.installBlocked));
