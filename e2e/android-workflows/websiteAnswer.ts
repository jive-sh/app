import { Schema } from "effect";

/**
 * What the passkey website asks for: a passkey Jive doesn't have, the one it has, and a new one. It prefers user
 * verification except where the name says otherwise.
 */
export const ASKS = ["unknown", "known", "known required", "known discouraged", "create", "create required", "create discouraged"] as const;
export type Ask = (typeof ASKS)[number];

/** What came of it: the passkey with the parts of its answer, or how the browser refused. */
const Got = Schema.Struct({ kind: Schema.Literal("got"), ask: Schema.Literals(ASKS), id: Schema.String, parts: Schema.Record(Schema.String, Schema.String) });
const Refused = Schema.Struct({ kind: Schema.Literal("refused"), ask: Schema.Literals(ASKS), error: Schema.String });
export const WebsiteAnswer = Schema.Union([Got, Refused]);
export type WebsiteAnswer = typeof WebsiteAnswer.Type;
