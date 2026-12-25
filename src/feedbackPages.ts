import { api } from "@jive-sh/server-client";
import { ConvexError, getFunctionName, makeFunctionReference, type FunctionArgs, type FunctionReturnType, type PaginationResult } from "./convex/functions";
import { useMemo, useState } from "react";
import { hasData, useLiveQueries } from "./liveQueries";

type FeedbackQuery = typeof api.feedback.listPosts | typeof api.feedback.listComments;
interface CursorRange {
  readonly key: string;
  readonly cursor: string | null;
  readonly endCursor?: string;
  readonly split?: { readonly left: CursorRange; readonly right: CursorRange };
}

/** The first page of a reading. Each restart gets its own `id`, which Convex keeps its own cursors for. */
const firstPage = (id: number): { readonly id: number; readonly ranges: readonly CursorRange[] } => ({
  id, ranges: [{ key: "first", cursor: null }],
});
const pageSize = 24;

function invalidCursor(error: Error): boolean {
  return error.message.includes("InvalidCursor") || (error instanceof ConvexError && typeof error.data === "object" && error.data !== null
    && "isConvexSystemError" in error.data && error.data.isConvexSystemError === true
    && "paginationError" in error.data && error.data.paginationError === "InvalidCursor");
}

/** Subscribe to explicit cursor ranges so a failed page can recover without unmounting the reader. */
export function useFeedbackPages<Query extends FeedbackQuery>({ query, args }: {
  readonly query: Query;
  readonly args: Omit<FunctionArgs<Query>, "paginationOpts"> | "skip";
}) {
  type Item = FunctionReturnType<Query>["page"][number];
  type Reply = PaginationResult<Item> | Error | undefined;
  const [state, setState] = useState(() => firstPage(0));
  const queryName = getFunctionName(query);
  const sessionToken = args === "skip" ? undefined : args.sessionToken;
  const section = args !== "skip" && "section" in args ? args.section : undefined;
  const postId = args !== "skip" && "postId" in args ? args.postId : undefined;
  const watched = useMemo(() => {
    if (sessionToken === undefined) return [];
    const ranges = state.ranges.flatMap((range) => range.split === undefined ? [range] : [range, range.split.left, range.split.right]);
    const filter: Record<string, string> = typeof section === "string" ? { section } : typeof postId === "string" ? { postId } : {};
    const reference = makeFunctionReference<"query">(queryName);
    return ranges.map(({ key, cursor, endCursor }) => ({
      key, query: reference, args: { ...filter, sessionToken, paginationOpts: { id: state.id, numItems: pageSize, cursor, ...(endCursor === undefined ? {} : { endCursor }) } },
      // A reader always starts at the first page, so only that one is worth keeping.
      cache: cursor === null && endCursor === undefined,
    }));
  }, [queryName, sessionToken, section, postId, state]);
  const reads = useLiveQueries(watched);
  const replies: Record<string, Reply> = Object.fromEntries(watched.map(({ key }, index) => {
    const read = reads[index];
    return [key, hasData(read) ? read.data : read._tag === "Failed" ? read.error : undefined];
  }));

  const results: Item[] = [];
  let last: PaginationResult<Item> | undefined, error: Error | undefined, loading = false;
  let ranges: readonly CursorRange[] | undefined;
  for (const range of state.ranges) {
    const reply = replies[range.key];
    if (reply instanceof Error) { error = reply; break; }
    if (reply === undefined) { loading = true; break; }
    if (range.split !== undefined) {
      const { left, right } = range.split;
      const leftReply = replies[left.key], rightReply = replies[right.key];
      const splitError = [leftReply, rightReply].find((result) => result instanceof Error);
      if (splitError !== undefined) {
        error = splitError;
        break;
      }
      if (leftReply !== undefined && rightReply !== undefined) {
        ranges = state.ranges.flatMap((page) => page.key === range.key ? [left, right] : [page]);
        loading = true;
        break;
      }
    } else if (reply.splitCursor && (reply.pageStatus === "SplitRequired" || reply.pageStatus === "SplitRecommended" || reply.page.length > pageSize * 2)) {
      const split = {
        left: { key: range.key + ".left", cursor: range.cursor, endCursor: reply.splitCursor },
        right: { key: range.key + ".right", cursor: reply.splitCursor, endCursor: reply.continueCursor },
      };
      ranges = state.ranges.map((page) => page.key === range.key ? { ...page, split } : page);
      loading = true;
      break;
    }
    if (reply.pageStatus === "SplitRequired") { loading = true; break; }
    results.push(...reply.page);
    last = reply;
  }
  const restart = error !== undefined && invalidCursor(error);
  if (restart) {
    setState(firstPage(state.id + 1));
    return { results, loading: true, canLoadMore: false, error: undefined, loadMore: () => undefined };
  }
  if (ranges !== undefined) setState({ ...state, ranges });
  const nextCursor = !loading && error === undefined && last?.isDone === false ? last.continueCursor : undefined;
  const loadMore = () => {
    if (nextCursor === undefined) return;
    setState((current) => current !== state ? current : {
      ...current, ranges: [...current.ranges, { key: "next:" + nextCursor, cursor: nextCursor }],
    });
  };
  return { results, loading, error, canLoadMore: nextCursor !== undefined, loadMore };
}
