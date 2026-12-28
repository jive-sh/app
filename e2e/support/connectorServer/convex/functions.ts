import {
  actionGeneric,
  internalMutationGeneric,
  internalQueryGeneric,
  mutationGeneric,
  queryGeneric,
  type ActionBuilder,
  type Auth,
  type DataModelFromSchemaDefinition,
  type GenericQueryCtx,
  type MutationBuilder,
  type QueryBuilder,
} from "convex/server";
import { Option, pipe, Schema } from "effect";
import type schema from "./schema";

/** Convex's function builders, which know this fixture's tables. A real server has these generated. */
type DataModel = DataModelFromSchemaDefinition<typeof schema>;
export const query: QueryBuilder<DataModel, "public"> = queryGeneric;
export const mutation: MutationBuilder<DataModel, "public"> = mutationGeneric;
export const action: ActionBuilder<DataModel, "public"> = actionGeneric;
export const internalQuery: QueryBuilder<DataModel, "internal"> = internalQueryGeneric;
export const internalMutation: MutationBuilder<DataModel, "internal"> = internalMutationGeneric;

/** What the caller is in the organization, as the token says that the server verified. None for a stranger. */
const readRole = Schema.decodeUnknownOption(Schema.Struct({ role: Schema.Literals(["owner", "member"]) }));
export const getRole = async ({ auth }: { readonly auth: Auth }) =>
  pipe(
    Option.fromNullOr(await auth.getUserIdentity()),
    Option.flatMap((identity) => readRole(identity)),
    Option.map(({ role }) => role),
  );

type Reader = Pick<GenericQueryCtx<DataModel>, "db">;
/** The one deployment a test described, none before it did. */
export const getDeployment = async ({ db }: Reader) => Option.fromNullOr(await db.query("dependencyDeployments").withIndex("by_creation_time").unique());
/** Why the deployment's installs are blocked, none when they aren't. */
export const getBlock = async (reader: Reader) =>
  Option.flatMap(await getDeployment(reader), (deployment) => Option.fromUndefinedOr(deployment.installBlocked));
