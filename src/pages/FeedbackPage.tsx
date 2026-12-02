import { api } from "@jive-sh/server-client";
import type { FunctionReturnType, PaginationOptions, PaginationResult } from "convex/server";
import { useCallback, useEffect, useRef, useState } from "react";
import { failureOf, Problem } from "../problem";
import { server, signedInToken } from "../session";
import { ErrorText } from "../theme/components";
import { Dim, PageColumn, Row, RowAction, RowActions } from "../theme/rows";
import { Spinner } from "../theme/tamagui";
import { FeedbackComposer, type FeedbackDraft } from "./FeedbackComposer";
import { FeedbackEntry, type FeedbackEntryData } from "./FeedbackEntry";
import type { FeedbackCategory } from "../place/feedbackPlaces";

type Post = FunctionReturnType<typeof api.feedback.listPosts>["page"][number];
type Comment = FunctionReturnType<typeof api.feedback.listComments>["page"][number];
type PageRange = Pick<PaginationOptions, "cursor" | "endCursor">;
type PageRequest<A> = (range: PageRange) => Promise<PaginationResult<A>>;
type Listing<A> =
  | { readonly status: "loading" }
  | { readonly status: "failed"; readonly message: string }
  | { readonly status: "shown"; readonly result: PaginationResult<A>; readonly problem?: string };
const pageSize = 24;

async function readPage<A>(request: PageRequest<A>, range: PageRange): Promise<PaginationResult<A>> {
  const result = await request(range);
  if (result.pageStatus !== "SplitRequired") return result;
  const { splitCursor, continueCursor } = result;
  if (!splitCursor || splitCursor === range.cursor || splitCursor === continueCursor) throw new Problem("Unavailable");
  const [first, second] = await Promise.all([
    readPage(request, { cursor: range.cursor, endCursor: splitCursor }),
    readPage(request, { cursor: splitCursor, endCursor: continueCursor }),
  ]);
  return { page: [...first.page, ...second.page], continueCursor, isDone: result.isDone };
}

function useFeedbackList<A>(request: PageRequest<A>, keyOf: (item: A) => string) {
  const [listing, setListing] = useState<Listing<A>>({ status: "loading" });
  const [loadingMore, setLoadingMore] = useState(false);
  const generation = useRef(0);
  const pageCount = useRef(1);
  const refresh = useCallback(async () => {
    const check = ++generation.current;
    setLoadingMore(false);
    try {
      let result = await readPage(request, { cursor: null });
      const rows = new Map(result.page.map((item) => [keyOf(item), item]));
      for (let page = 1; page < pageCount.current && !result.isDone && generation.current === check; page++) {
        result = await readPage(request, { cursor: result.continueCursor });
        for (const item of result.page) rows.set(keyOf(item), item);
      }
      if (generation.current === check) setListing({ status: "shown", result: { ...result, page: [...rows.values()] } });
    } catch (cause) {
      if (generation.current !== check) return;
      const message = failureOf(cause);
      setListing((previous) => previous.status === "shown" ? { ...previous, problem: message } : { status: "failed", message });
    }
  }, [keyOf, request]);

  useEffect(() => {
    void refresh();
    return () => { ++generation.current; };
  }, [refresh]);

  const more = async () => {
    if (listing.status !== "shown" || listing.result.isDone || loadingMore) return;
    const check = ++generation.current;
    setLoadingMore(true);
    try {
      const result = await readPage(request, { cursor: listing.result.continueCursor });
      if (generation.current === check) {
        pageCount.current += 1;
        const rows = new Map(listing.result.page.map((item) => [keyOf(item), item]));
        for (const item of result.page) rows.set(keyOf(item), item);
        setListing({ status: "shown", result: { ...result, page: [...rows.values()] } });
      }
    } catch (cause) {
      if (generation.current === check) setListing({ ...listing, problem: failureOf(cause) });
    } finally {
      if (generation.current === check) setLoadingMore(false);
    }
  };
  return { listing, refresh, more, loadingMore };
}

const itemOf = (entry: Post | Comment): FeedbackEntryData => ({
  author: entry.author?.username ?? "unknown",
  postedAt: entry.createdAt,
  text: entry.body,
  score: entry.score,
  ownVote: entry.myVote,
  ...("title" in entry ? { title: entry.title, packageName: entry.packageName ?? undefined } : {}),
});
const keyOfPost = (post: Post): string => post.postId;
const keyOfComment = (comment: Comment): string => comment.commentId;

export function FeedbackPage({ section }: { readonly section: FeedbackCategory }) {
  const [writing, setWriting] = useState(false);
  const [expanded, setExpanded] = useState<Post["postId"]>();
  const [packages, setPackages] = useState<ReadonlyArray<string>>();
  const request = useCallback(async (range: PageRange) => server.query(api.feedback.listPosts, {
    sessionToken: await signedInToken(), section, paginationOpts: { ...range, numItems: pageSize },
  }), [section]);
  const { listing, refresh, more, loadingMore } = useFeedbackList(request, keyOfPost);

  useEffect(() => {
    if (section !== "workflows") return;
    let open = true;
    void (async () => {
      try {
        const workflows = await server.query(api.workflows.list, { sessionToken: await signedInToken() });
        if (open) setPackages(workflows.map(({ name }) => name));
      } catch {
        // The composer can still accept an exact public package name.
      }
    })();
    return () => { open = false; };
  }, [section]);

  const post = async ({ title, text, packageName }: FeedbackDraft) => {
    await server.action(api.feedback.createPost, {
      sessionToken: await signedInToken(), section, title: title ?? "", body: text, ...(typeof packageName === "string" ? { packageName } : {}),
    });
    setWriting(false);
    await refresh();
  };
  const perform = async (action: (token: string) => Promise<unknown>) => {
    await action(await signedInToken());
    await refresh();
  };

  return (
    <PageColumn>
      {writing ? <FeedbackComposer kind="post" allowPackage={section !== "platform"} packages={packages}
        submitLabel="Post" onCancel={() => setWriting(false)} onSubmit={post} />
        : <Row py="0" borderBottomWidth={0}><RowAction onPress={() => setWriting(true)}>New post</RowAction></Row>}
      {listing.status !== "shown" ? <ListStatus listing={listing} /> : (
        <>
          {listing.problem === undefined ? null : <Row><ErrorText mt="0" text="left">{listing.problem}</ErrorText></Row>}
          {listing.result.page.length === 0 ? <Row><Dim>No posts</Dim></Row> : null}
          {listing.result.page.map((entry) => (
            <FeedbackEntry key={entry.postId} kind="post" entry={itemOf(entry)} allowPackage={section !== "platform"} packages={packages}
              edit={entry.canEdit ? ({ title, text, packageName }) => perform((sessionToken) => server.action(api.feedback.editPost, {
                sessionToken, postId: entry.postId, title: title ?? "", body: text,
                ...(packageName === undefined ? {} : { packageName }),
              })) : undefined}
              remove={entry.canRemove ? () => perform((sessionToken) => server.mutation(api.feedback.deletePost, { sessionToken, postId: entry.postId })) : undefined}
              vote={(vote) => perform((sessionToken) => server.mutation(api.feedback.votePost, { sessionToken, postId: entry.postId, vote }))}>
              <RowActions><RowAction onPress={() => setExpanded(expanded === entry.postId ? undefined : entry.postId)}>
                {expanded === entry.postId ? "Hide comments" : "Comments"}
              </RowAction></RowActions>
              {expanded === entry.postId ? <Comments postId={entry.postId} /> : null}
            </FeedbackEntry>
          ))}
          {listing.result.isDone ? null : <More loading={loadingMore} onPress={() => void more()} />}
        </>
      )}
    </PageColumn>
  );
}

function Comments({ postId }: { readonly postId: Post["postId"] }) {
  const [writing, setWriting] = useState(false);
  const request = useCallback(async (range: PageRange) => server.query(api.feedback.listComments, {
    sessionToken: await signedInToken(), postId, paginationOpts: { ...range, numItems: pageSize },
  }), [postId]);
  const { listing, refresh, more, loadingMore } = useFeedbackList(request, keyOfComment);
  const perform = async (action: (token: string) => Promise<unknown>) => {
    await action(await signedInToken());
    await refresh();
  };
  if (listing.status !== "shown") return <ListStatus listing={listing} />;
  return (
    <>
      {listing.problem === undefined ? null : <ErrorText mt="0" text="left">{listing.problem}</ErrorText>}
      {listing.result.page.length === 0 ? <Dim>No comments</Dim> : null}
      {listing.result.page.map((entry) => (
        <FeedbackEntry key={entry.commentId} kind="comment" entry={itemOf(entry)}
          edit={entry.canEdit ? ({ text }) => perform((sessionToken) => server.mutation(api.feedback.editComment, {
            sessionToken, commentId: entry.commentId, body: text,
          })) : undefined}
          remove={entry.canRemove ? () => perform((sessionToken) => server.mutation(api.feedback.deleteComment, { sessionToken, commentId: entry.commentId })) : undefined}
          vote={(vote) => perform((sessionToken) => server.mutation(api.feedback.voteComment, { sessionToken, commentId: entry.commentId, vote }))} />
      ))}
      {listing.result.isDone ? null : <More loading={loadingMore} onPress={() => void more()} />}
      {writing ? <FeedbackComposer kind="comment" submitLabel="Comment" onCancel={() => setWriting(false)}
        onSubmit={async ({ text }) => { await perform((sessionToken) => server.mutation(api.feedback.createComment, { sessionToken, postId, body: text })); setWriting(false); }} />
        : <RowActions><RowAction onPress={() => setWriting(true)}>Add comment</RowAction></RowActions>}
    </>
  );
}

function ListStatus({ listing }: { readonly listing: Exclude<Listing<unknown>, { status: "shown" }> }) {
  return <Row>{listing.status === "loading" ? <Spinner color="color" self="flex-start" /> : <ErrorText mt="0" text="left">{listing.message}</ErrorText>}</Row>;
}

function More({ loading, onPress }: { readonly loading: boolean; readonly onPress: () => void }) {
  return <Row>{loading ? <Spinner color="color" self="flex-start" /> : <RowAction onPress={onPress}>More</RowAction>}</Row>;
}
