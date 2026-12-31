import { expect, test } from "bun:test";
import { Option, Schema } from "effect";
import { PUBLIC_REVIEWS } from "../reviews";
import { VisiblePart, WebviewProps } from "./webviewProps";

/** What the app hands the diagram's webview, sent as Expo sends it: as JSON. */

const review = Option.getOrThrow(Option.fromUndefinedOr(PUBLIC_REVIEWS["skill-refinement"]));
const graphOf = (graphs: typeof review.today) => Option.getOrThrow(Option.fromUndefinedOr(graphs[review.workflow]));
const current = graphOf(review.today);
const proposed = graphOf(review.proposed);

const least: typeof WebviewProps.Type = {
  workflow: review.workflow,
  source: { kind: "live", graph: current },
  maybeCompare: Option.none(),
  commentCounts: {},
  dark: false,
  colors: { background: "#fff", text: "#000" },
  maybeServer: Option.none(),
  startFullscreen: false,
  maybeExpandedHeight: Option.none(),
  isPanShared: false,
  isAppShown: true,
};
const most: typeof WebviewProps.Type = {
  ...least,
  source: { kind: "static", graphs: review.proposed },
  commentCounts: { "step:judge": 2 },
  dark: true,
  startFullscreen: true,
  isPanShared: true,
  isAppShown: false,
  maybeCompare: Option.some({ current, proposed, side: "proposed", otherGraphs: review.today }),
  maybeServer: Option.some({ organization: "studio", url: "https://studio.convex.cloud" }),
  maybeExpandedHeight: Option.some(640),
};

test.each([
  { name: "nothing but a graph", props: least },
  { name: "everything", props: most },
])("$name arrives as it was sent", ({ props }) => {
  const sent = JSON.stringify(Schema.encodeSync(WebviewProps)(props));
  expect(Schema.decodeUnknownSync(WebviewProps)(JSON.parse(sent))).toEqual(props);
});

test.each([{ maybePart: Option.some({ top: 120, bottom: 640 }) }, { maybePart: Option.none() }])(
  "the part that shows arrives as $maybePart",
  ({ maybePart }) => {
    const Sent = Schema.fromJsonString(VisiblePart);
    expect(Schema.decodeSync(Sent)(Schema.encodeSync(Sent)(maybePart))).toEqual(maybePart);
  },
);

test("what is none isn't sent", () => {
  expect(Object.keys(Schema.encodeSync(WebviewProps)(least)).toSorted()).toEqual([
    "colors",
    "commentCounts",
    "dark",
    "isAppShown",
    "isPanShared",
    "source",
    "startFullscreen",
    "workflow",
  ]);
});
