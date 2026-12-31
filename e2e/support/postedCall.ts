import { Array as Arr, Option, pipe, Schema } from "effect";
import type { Request } from "playwright";

/** A call of a Convex function, as the app's client posts it. */
export interface PostedCall {
  /** `connectors:groups` */
  readonly name: string;
  readonly args: Readonly<Record<string, unknown>>;
}

const Posted = Schema.fromJsonString(Schema.Struct({ path: Schema.String, args: Schema.Array(Schema.Record(Schema.String, Schema.Unknown)) }));

/** The call a request's body makes, none for one that is no call. */
export const readPostedCall = (body: string): Option.Option<PostedCall> =>
  Option.map(Schema.decodeUnknownOption(Posted)(body), ({ path, args }) => ({
    name: path.replace(".js:", ":"),
    args: Option.getOrElse(Arr.head(args), () => ({})),
  }));

/** The call a page's request makes, none for a request that is no call. */
export const getPostedCall = (request: Request): Option.Option<PostedCall> => pipe(Option.fromNullOr(request.postData()), Option.flatMap(readPostedCall));

/** One of a call's texts, empty when the call doesn't have it. */
export const textArg = ({ args }: Pick<PostedCall, "args">, name: string): string => {
  const value = args[name];
  return typeof value === "string" ? value : "";
};
