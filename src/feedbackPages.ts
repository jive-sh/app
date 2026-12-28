import { api } from "@jive-sh/server-client";
import { Array as Arr, Option, pipe, Predicate, Schema } from "effect";
import { unwrapConvexErrorData } from "./convex/errors";
import type { FunctionArgs, FunctionReturnType, PaginationResult } from "./convex/functions";
import { useMemo, useState } from "react";
import { LiveRead, useLiveQueries } from "./liveQueries";

const pageSize = 24;

/** Where a page starts, none for the first one, and where it ends once that is settled. */
interface CursorRange {
  readonly key: string;
  readonly maybeCursor: Option.Option<string>;
  readonly maybeEndCursor: Option.Option<string>;
}
/** A page of the reading, and the two it is read as once it grew too long. */
interface PageRange extends CursorRange {
  readonly maybeSplit: Option.Option<{ readonly left: CursorRange; readonly right: CursorRange }>;
}
interface Reading {
  /** Each restart gets its own, which Convex keeps its own cursors for. */
  readonly id: number;
  readonly ranges: ReadonlyArray<PageRange>;
}
const whole = (range: CursorRange): PageRange => ({ ...range, maybeSplit: Option.none() });
const startReading = (id: number): Reading => ({
  id,
  ranges: [whole({ key: "first", maybeCursor: Option.none(), maybeEndCursor: Option.none() })],
});

/** A page as Convex is asked for it: null is the start. Saved copies are named by this text, so its order stays. */
const PaginationOptions = pipe(
  Schema.Struct({
    id: Schema.Number,
    numItems: Schema.Number,
    maybeCursor: Schema.OptionFromNullOr(Schema.String),
    maybeEndCursor: Schema.OptionFromOptionalKey(Schema.String),
  }),
  Schema.encodeKeys({ maybeCursor: "cursor", maybeEndCursor: "endCursor" }),
);

const isInvalidCursor = (error: Error): boolean =>
  error.message.includes("InvalidCursor") ||
  Option.exists(
    unwrapConvexErrorData(error),
    (data) =>
      Predicate.hasProperty(data, "isConvexSystemError") &&
      data.isConvexSystemError === true &&
      Predicate.hasProperty(data, "paginationError") &&
      data.paginationError === "InvalidCursor",
  );

/** What the pages read so far come to. */
interface Joined<Item> {
  readonly results: ReadonlyArray<Item>;
  /** Whether a page is still on its way. */
  readonly loading: boolean;
  readonly maybeError: Option.Option<Error>;
  /** Where the page after the last one starts. */
  readonly maybeNextCursor: Option.Option<string>;
  /** The ranges to read from now on, when a page grew too long or both its halves arrived. */
  readonly maybeRanges: Option.Option<ReadonlyArray<PageRange>>;
}

/** Where to split a page that grew too long. */
const getSplitCursor = <Item>(page: PaginationResult<Item>): Option.Option<string> =>
  pipe(
    Option.fromNullishOr(page.splitCursor),
    Option.filter((cursor) => cursor !== ""),
    Option.filter(
      () =>
        page.page.length > pageSize * 2 ||
        Option.exists(Option.fromNullishOr(page.pageStatus), (status) => status === "SplitRequired" || status === "SplitRecommended"),
    ),
  );

function joinPages<Item>(ranges: ReadonlyArray<PageRange>, readOf: (range: CursorRange) => LiveRead<PaginationResult<Item>>): Joined<Item> {
  const results: Array<Item> = [];
  let maybeNextCursor = Option.none<string>();
  const stop = { results, loading: false, maybeError: Option.none(), maybeNextCursor: Option.none(), maybeRanges: Option.none() } satisfies Joined<Item>;
  const reading: Joined<Item> = { ...stop, loading: true };
  for (const range of ranges) {
    const read = readOf(range);
    if (read._tag === "Failed") return { ...stop, maybeError: Option.some(read.error) };
    if (read._tag === "Loading") return reading;
    const page = read.data;
    if (Option.isSome(range.maybeSplit)) {
      const { left, right } = range.maybeSplit.value;
      const halves = [readOf(left), readOf(right)];
      const maybeFailed = Arr.findFirst(halves, (half) => half._tag === "Failed");
      if (Option.isSome(maybeFailed)) return { ...stop, maybeError: Option.some(maybeFailed.value.error) };
      if (halves.every((half) => half._tag !== "Loading")) {
        return { ...reading, maybeRanges: Option.some(ranges.flatMap((one) => (one.key === range.key ? [whole(left), whole(right)] : [one]))) };
      }
    } else {
      const maybeSplitCursor = getSplitCursor(page);
      if (Option.isSome(maybeSplitCursor)) {
        const maybeSplit = Option.some({
          left: { key: range.key + ".left", maybeCursor: range.maybeCursor, maybeEndCursor: maybeSplitCursor },
          right: { key: range.key + ".right", maybeCursor: maybeSplitCursor, maybeEndCursor: Option.some(page.continueCursor) },
        });
        return { ...reading, maybeRanges: Option.some(ranges.map((one) => (one.key === range.key ? { ...one, maybeSplit } : one))) };
      }
    }
    if (Option.contains(Option.fromNullishOr(page.pageStatus), "SplitRequired")) return reading;
    results.push(...page.page);
    maybeNextCursor = page.isDone ? Option.none() : Option.some(page.continueCursor);
  }
  return { ...stop, maybeNextCursor };
}

/** A list read page by page. */
export interface FeedbackPages<Item> {
  readonly results: ReadonlyArray<Item>;
  readonly loading: boolean;
  readonly maybeError: Option.Option<Error>;
  /** Reads the page after the last one, none while there is no such page or it isn't known yet. */
  readonly maybeLoadMore: Option.Option<() => void>;
}

/** Subscribe to explicit cursor ranges so a failed page can recover without unmounting the reader. */
function useReading() {
  const [reading, setReading] = useState(() => startReading(0));
  const { id, ranges } = reading;
  const watched = useMemo(
    () =>
      ranges
        .flatMap((range): ReadonlyArray<CursorRange> => [
          range,
          ...Option.match(range.maybeSplit, { onNone: () => [], onSome: ({ left, right }) => [left, right] }),
        ])
        .map(({ key, maybeCursor, maybeEndCursor }) => ({
          key,
          paginationOpts: Schema.encodeSync(PaginationOptions)({ id, numItems: pageSize, maybeCursor, maybeEndCursor }),
          // A reader always starts at the first page, so only that one is worth keeping.
          cache: Option.isNone(maybeCursor) && Option.isNone(maybeEndCursor),
        })),
    [id, ranges],
  );

  const join = <Item>(reads: ReadonlyArray<LiveRead<PaginationResult<Item>>>): FeedbackPages<Item> => {
    const readOf = ({ key }: CursorRange) =>
      Option.getOrElse(
        Option.flatMap(
          Arr.findFirstIndex(watched, (one) => one.key === key),
          (index) => Arr.get(reads, index),
        ),
        () => LiveRead.Loading(),
      );
    const { results, loading, maybeError, maybeNextCursor, maybeRanges } = joinPages(ranges, readOf);
    if (Option.exists(maybeError, isInvalidCursor)) {
      setReading(startReading(id + 1));
      return { results, loading: true, maybeError: Option.none(), maybeLoadMore: Option.none() };
    }
    if (Option.isSome(maybeRanges)) setReading({ id, ranges: maybeRanges.value });
    const maybeLoadMore = Option.map(maybeNextCursor, (cursor) => () => {
      const next = whole({ key: "next:" + cursor, maybeCursor: Option.some(cursor), maybeEndCursor: Option.none() });
      setReading((current) => (current === reading ? { id, ranges: [...ranges, next] } : current));
    });
    return { results, loading, maybeError, maybeLoadMore };
  };
  return { watched, join };
}

export type FeedbackPost = FunctionReturnType<typeof api.feedback.listPosts>["page"][number];
export type FeedbackComment = FunctionReturnType<typeof api.feedback.listComments>["page"][number];

/** The posts of one category, the newest first. Loading while nobody is signed in. */
export function useFeedbackPosts({
  maybeToken,
  section,
}: {
  readonly maybeToken: Option.Option<string>;
  readonly section: FunctionArgs<typeof api.feedback.listPosts>["section"];
}): FeedbackPages<FeedbackPost> {
  const { watched, join } = useReading();
  return join(
    useLiveQueries(
      Option.match(maybeToken, {
        onNone: () => [],
        onSome: (sessionToken) =>
          watched.map(({ paginationOpts, cache }) => ({ query: api.feedback.listPosts, args: { section, sessionToken, paginationOpts }, cache })),
      }),
    ),
  );
}

/** One post's comments. Loading while nobody is signed in. */
export function useFeedbackComments({
  maybeToken,
  postId,
}: {
  readonly maybeToken: Option.Option<string>;
  readonly postId: FeedbackPost["postId"];
}): FeedbackPages<FeedbackComment> {
  const { watched, join } = useReading();
  return join(
    useLiveQueries(
      Option.match(maybeToken, {
        onNone: () => [],
        onSome: (sessionToken) =>
          watched.map(({ paginationOpts, cache }) => ({ query: api.feedback.listComments, args: { postId, sessionToken, paginationOpts }, cache })),
      }),
    ),
  );
}
