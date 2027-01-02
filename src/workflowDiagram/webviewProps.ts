import { pipe, Schema } from "effect";
import { Graph } from "./graph";

/**
 * What the app hands the diagram's webview, which it reaches as JSON. An Option doesn't survive that, so the app encodes
 * these and the webview decodes them. A field that is none isn't sent.
 */
export const WebviewProps = pipe(
  Schema.Struct({
    workflow: Schema.String,
    source: Schema.Union([
      Schema.Struct({ kind: Schema.Literal("live"), graph: Graph }),
      Schema.Struct({ kind: Schema.Literal("static"), graphs: Schema.Record(Schema.String, Graph) }),
    ]),
    maybeCompare: Schema.OptionFromOptionalKey(
      Schema.Struct({
        current: Graph,
        proposed: Graph,
        side: Schema.Literals(["current", "proposed"]),
        otherGraphs: Schema.Record(Schema.String, Graph),
      }),
    ),
    commentCounts: Schema.Record(Schema.String, Schema.Number),
    dark: Schema.Boolean,
    /** The page's own colours, so the webview reads as part of it. */
    colors: Schema.Struct({ background: Schema.String, text: Schema.String }),
    /** The organization's server, for a live source. */
    maybeServer: Schema.OptionFromOptionalKey(Schema.Struct({ organization: Schema.String, url: Schema.String })),
    startFullscreen: Schema.Boolean,
    /** How tall the page is that the diagram fills, none while it doesn't. */
    maybeExpandedHeight: Schema.OptionFromOptionalKey(Schema.Number),
    /** Whether another diagram beside this one pans with it. */
    isPanShared: Schema.Boolean,
    /** Whether the app may be on the screen (any state but the background), which the webview can't tell by itself. */
    isAppShown: Schema.Boolean,
  }),
  Schema.encodeKeys({ maybeCompare: "compare", maybeServer: "server", maybeExpandedHeight: "expandedHeight" }),
);

/** What the app answers the webview's question which part of its height shows, from the webview's own top: null when it can't say. */
export const VisiblePart = Schema.OptionFromNullOr(Schema.Struct({ top: Schema.Number, bottom: Schema.Number }));
