import { Schema } from "effect";

/** An object with these fields, and whatever else it has as it came. */
const withFields = <Fields extends Schema.Struct.Fields>(fields: Fields) =>
  Schema.StructWithRest(Schema.Struct(fields), [Schema.Record(Schema.String, Schema.Unknown)]);

/**
 * What the server asks a passkey prompt for, in WebAuthn's JSON form. It types these `any`, so each is checked for what a
 * prompt can't open without, and everything else it sends is passed on as it came.
 */
export const CreationOptions = withFields({
  challenge: Schema.String,
  rp: withFields({ name: Schema.String }),
  user: withFields({ id: Schema.String, name: Schema.String, displayName: Schema.String }),
  pubKeyCredParams: Schema.mutable(Schema.Array(Schema.Struct({ alg: Schema.Number, type: Schema.Literal("public-key") }))),
});
export type CreationOptions = typeof CreationOptions.Type;

export const RequestOptions = withFields({ challenge: Schema.String });
export type RequestOptions = typeof RequestOptions.Type;

export const readCreationOptions = Schema.decodeUnknownSync(CreationOptions);
export const readRequestOptions = Schema.decodeUnknownSync(RequestOptions);
