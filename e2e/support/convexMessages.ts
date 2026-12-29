import { Schema } from "effect";

const Args = Schema.Array(Schema.Unknown);
const Added = Schema.Struct({ type: Schema.Literal("Add"), queryId: Schema.Number, udfPath: Schema.String, args: Args });
const Removed = Schema.Struct({ type: Schema.Literal("Remove"), queryId: Schema.Number });

/** What Convex's client sends over its socket. */
const Message = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("Authenticate"),
    baseVersion: Schema.Number,
  }),
  Schema.Struct({ type: Schema.Literal("ModifyQuerySet"), newVersion: Schema.Number, modifications: Schema.Array(Schema.Union([Added, Removed])) }),
  Schema.Struct({ type: Schema.Literals(["Mutation", "Action"]), requestId: Schema.Number, udfPath: Schema.String, args: Args }),
  Schema.Struct({ type: Schema.Literals(["Connect", "Event"]) }),
]);
export type Message = typeof Message.Type;
export type Query = typeof Added.Type;
export const readMessage = Schema.decodeUnknownSync(Schema.fromJsonString(Message));
