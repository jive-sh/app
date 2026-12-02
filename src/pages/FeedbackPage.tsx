import { api } from "@jive-sh/server-client";
import { usePaginatedQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { Component, useState, type ReactNode } from "react";
import { useLiveQuery, useLiveSession } from "../liveQueries";
import { failureOf, isSessionEnded } from "../problem";
import { endSession } from "../sessionState";
import { server, signedInToken } from "../session";
import { ErrorText } from "../theme/components";
import { Dim, PageColumn, Row, RowAction, RowActions } from "../theme/rows";
import { Spinner } from "../theme/tamagui";
import { FeedbackComposer, type FeedbackDraft } from "./FeedbackComposer";
import { FeedbackEntry, type FeedbackEntryData } from "./FeedbackEntry";
import type { FeedbackCategory } from "../place/feedbackPlaces";

type Post = FunctionReturnType<typeof api.feedback.listPosts>["page"][number];
type Comment = FunctionReturnType<typeof api.feedback.listComments>["page"][number];
const pageSize = 24;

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
  const packages = workflows.status === "success" ? workflows.data.map(({ name }) => name) : undefined;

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
      <FeedbackReadBoundary token={token}><Posts token={token} section={section} packages={packages} /></FeedbackReadBoundary>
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
  const listing = usePaginatedQuery(api.feedback.listPosts,
    token === undefined ? "skip" : { sessionToken: token, section }, { initialNumItems: pageSize });
  if (listing.status === "LoadingFirstPage") return <ListStatus />;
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
          {expanded === entry.postId ? <FeedbackReadBoundary token={token}><Comments postId={entry.postId} /></FeedbackReadBoundary> : null}
        </FeedbackEntry>
      ))}
      {listing.status === "CanLoadMore" || listing.status === "LoadingMore" ? <More loading={listing.isLoading} onPress={() => listing.loadMore(pageSize)} /> : null}
    </>
  );
}

function Comments({ postId }: { readonly postId: Post["postId"] }) {
  const [writing, setWriting] = useState(false);
  const token = useLiveSession();
  const listing = usePaginatedQuery(api.feedback.listComments,
    token === undefined ? "skip" : { sessionToken: token, postId }, { initialNumItems: pageSize });
  if (listing.status === "LoadingFirstPage") return <ListStatus />;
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
      {listing.status === "CanLoadMore" || listing.status === "LoadingMore" ? <More loading={listing.isLoading} onPress={() => listing.loadMore(pageSize)} /> : null}
      {writing ? <FeedbackComposer kind="comment" submitLabel="Comment" onCancel={() => setWriting(false)}
        onSubmit={async ({ text }) => { await perform((sessionToken) => server.mutation(api.feedback.createComment, { sessionToken, postId, body: text })); setWriting(false); }} />
        : <RowActions><RowAction onPress={() => setWriting(true)}>Add comment</RowAction></RowActions>}
    </>
  );
}

class FeedbackReadBoundary extends Component<{ readonly token: string | undefined; readonly children: ReactNode }, { error?: Error }> {
  state: { error?: Error } = {};

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error) {
    if (this.props.token !== undefined && isSessionEnded(error)) void endSession(this.props.token);
  }

  render() {
    const { error } = this.state;
    return error === undefined ? this.props.children : <Row><ErrorText mt="0" text="left">{failureOf(error)}</ErrorText></Row>;
  }
}

function ListStatus() {
  return <Row><Spinner color="color" self="flex-start" /></Row>;
}

function More({ loading, onPress }: { readonly loading: boolean; readonly onPress: () => void }) {
  return <Row>{loading ? <Spinner color="color" self="flex-start" /> : <RowAction onPress={onPress}>More</RowAction>}</Row>;
}
