import { api } from "@jive-sh/server-client";
import type { FunctionReturnType } from "../convex/functions";
import { useState } from "react";
import { useFeedbackPages } from "../feedbackPages";
import { hasData, useLiveQuery, useLiveSession } from "../liveQueries";
import { failureOf } from "../problem";
import { server, signedInToken } from "../session";
import { ErrorText } from "../theme/components";
import { Dim, PageColumn, Row, RowAction, RowActions } from "../theme/rows";
import { Spinner } from "../theme/tamagui";
import { FeedbackComposer, type FeedbackDraft } from "./FeedbackComposer";
import { FeedbackEntry, type FeedbackEntryData } from "./FeedbackEntry";
import type { FeedbackCategory } from "../place/feedbackPlaces";

type Post = FunctionReturnType<typeof api.feedback.listPosts>["page"][number];
type Comment = FunctionReturnType<typeof api.feedback.listComments>["page"][number];

const itemOf = (entry: Post | Comment): FeedbackEntryData => ({
  author: entry.author?.username ?? "unknown",
  postedAt: entry.createdAt,
  text: entry.body,
  score: entry.score,
  ownVote: entry.myVote,
  ...("title" in entry ? { title: entry.title, packageName: entry.packageName ?? undefined } : {}),
});
export function FeedbackPage({ section }: { readonly section: FeedbackCategory }) {
  const [writing, setWriting] = useState(false);
  const token = useLiveSession();
  const workflows = useLiveQuery(api.workflows.list,
    token !== undefined && section === "workflows" ? { sessionToken: token } : "skip");
  const packages = hasData(workflows) ? workflows.data.map(({ name }) => name) : undefined;

  const post = async ({ title, text, packageName }: FeedbackDraft) => {
    await server.action(api.feedback.createPost, {
      sessionToken: await signedInToken(), section, title: title ?? "", body: text, ...(typeof packageName === "string" ? { packageName } : {}),
    });
    setWriting(false);
  };
  return (
    <PageColumn>
      {writing ? <FeedbackComposer kind="post" allowPackage={section !== "platform"} packages={packages}
        submitLabel="Post" onCancel={() => setWriting(false)} onSubmit={post} />
        : <Row py="0" borderBottomWidth={0}><RowAction onPress={() => setWriting(true)}>New post</RowAction></Row>}
      <Posts key={token} token={token} section={section} packages={packages} />
    </PageColumn>
  );
}

const perform = async (action: (token: string) => Promise<unknown>) => { await action(await signedInToken()); };

function Posts({ token, section, packages }: {
  readonly token: string | undefined;
  readonly section: FeedbackCategory;
  readonly packages: ReadonlyArray<string> | undefined;
}) {
  const [expanded, setExpanded] = useState<Post["postId"]>();
  const listing = useFeedbackPages({ query: api.feedback.listPosts, args: token === undefined ? "skip" : { sessionToken: token, section } });
  if (listing.error !== undefined) return <ListProblem error={listing.error} />;
  if (listing.loading && listing.results.length === 0) return <ListStatus />;
  return (
    <>
      {listing.results.length === 0 ? <Row><Dim>No posts</Dim></Row> : null}
      {listing.results.map((entry) => (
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
      {listing.canLoadMore || listing.loading ? <More loading={listing.loading} onPress={listing.loadMore} /> : null}
    </>
  );
}

function Comments({ postId }: { readonly postId: Post["postId"] }) {
  const [writing, setWriting] = useState(false);
  const token = useLiveSession();
  const listing = useFeedbackPages({ query: api.feedback.listComments, args: token === undefined ? "skip" : { sessionToken: token, postId } });
  if (listing.error !== undefined) return <ListProblem error={listing.error} />;
  if (listing.loading && listing.results.length === 0) return <ListStatus />;
  return (
    <>
      {listing.results.length === 0 ? <Dim>No comments</Dim> : null}
      {listing.results.map((entry) => (
        <FeedbackEntry key={entry.commentId} kind="comment" entry={itemOf(entry)}
          edit={entry.canEdit ? ({ text }) => perform((sessionToken) => server.mutation(api.feedback.editComment, {
            sessionToken, commentId: entry.commentId, body: text,
          })) : undefined}
          remove={entry.canRemove ? () => perform((sessionToken) => server.mutation(api.feedback.deleteComment, { sessionToken, commentId: entry.commentId })) : undefined}
          vote={(vote) => perform((sessionToken) => server.mutation(api.feedback.voteComment, { sessionToken, commentId: entry.commentId, vote }))} />
      ))}
      {listing.canLoadMore || listing.loading ? <More loading={listing.loading} onPress={listing.loadMore} /> : null}
      {writing ? <FeedbackComposer kind="comment" submitLabel="Comment" onCancel={() => setWriting(false)}
        onSubmit={async ({ text }) => { await perform((sessionToken) => server.mutation(api.feedback.createComment, { sessionToken, postId, body: text })); setWriting(false); }} />
        : <RowActions><RowAction onPress={() => setWriting(true)}>Add comment</RowAction></RowActions>}
    </>
  );
}

function ListProblem({ error }: { readonly error: Error }) {
  return <Row><ErrorText mt="0" text="left">{failureOf(error)}</ErrorText></Row>;
}

function ListStatus() {
  return <Row><Spinner color="color" self="flex-start" /></Row>;
}

function More({ loading, onPress }: { readonly loading: boolean; readonly onPress: () => void }) {
  return <Row>{loading ? <Spinner color="color" self="flex-start" /> : <RowAction onPress={onPress}>More</RowAction>}</Row>;
}
