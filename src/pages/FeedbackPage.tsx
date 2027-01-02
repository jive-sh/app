import { api } from "@jive-sh/server-client";
import { Option, pipe, Schema } from "effect";
import { useState } from "react";
import { useFeedbackComments, useFeedbackPosts, type FeedbackComment, type FeedbackPages, type FeedbackPost } from "../feedbackPages";
import { hasData, type LiveRead, useLiveQuery, useSessionToken, whenSignedIn } from "../liveQueries";
import { formatFailure } from "../problem";
import { server, signedInToken } from "../session";
import { ErrorText } from "../theme/components";
import { Dim, PageColumn, Row, RowAction, RowActions } from "../theme/rows";
import { Spinner } from "../theme/tamagui";
import { UNKNOWN } from "./deviceTexts";
import { BLANK, FeedbackComposer, PackageChange, PackageField, type FeedbackDraft } from "./FeedbackComposer";
import { FeedbackEntry, type FeedbackEntryData } from "./FeedbackEntry";
import type { FeedbackCategory } from "../place/feedbackPlaces";

const entryOf = (entry: FeedbackPost | FeedbackComment) => ({
  author: Option.match(Option.fromNullOr(entry.author), { onNone: () => UNKNOWN, onSome: ({ username }) => username }),
  postedAt: entry.createdAt,
  text: entry.body,
  score: entry.score,
  ownVote: entry.myVote,
});
const postEntry = (post: FeedbackPost): FeedbackEntryData => ({ ...entryOf(post), title: post.title, maybePackageName: Option.fromNullOr(post.packageName) });
const commentEntry = (comment: FeedbackComment): FeedbackEntryData => ({ ...entryOf(comment), title: "", maybePackageName: Option.none() });

/** The server takes null for a post that no longer names a package. */
const SentPackage = pipe(Schema.Struct({ maybePackageName: Schema.OptionFromNullOr(Schema.String) }), Schema.encodeKeys({ maybePackageName: "packageName" }));
const sentPackage = PackageChange.$match({
  Kept: () => ({}),
  Cleared: () => Schema.encodeSync(SentPackage)({ maybePackageName: Option.none() }),
  Named: ({ name }) => Schema.encodeSync(SentPackage)({ maybePackageName: Option.some(name) }),
});

const perform = async (action: (token: string) => Promise<unknown>) => {
  await action(await signedInToken());
};

export function FeedbackPage({ section }: { readonly section: FeedbackCategory }) {
  const [writing, setWriting] = useState(false);
  const maybeToken = useSessionToken();
  const workflows = useLiveQuery(api.workflows.list, section === "workflows" ? whenSignedIn(maybeToken, (sessionToken) => ({ sessionToken })) : "skip");
  const indexed = useLiveQuery(
    api.packageIndex.list,
    section === "connectors" ? { kind: "connector" } : section === "abstractions" ? { kind: "abstraction" } : "skip",
  );
  const packages: LiveRead<ReadonlyArray<{ readonly name: string }>> = section === "workflows" ? workflows : indexed;
  const packageField =
    section === "platform"
      ? PackageField.Absent()
      : hasData(packages)
        ? PackageField.Chosen({ names: packages.data.map(({ name }) => name) })
        : PackageField.Typed();

  const post = async ({ title, text, packageChange, attemptId }: FeedbackDraft) => {
    await perform((sessionToken) =>
      server.action(api.feedback.createPost, {
        sessionToken,
        attemptId,
        section,
        title,
        body: text,
        ...(packageChange._tag === "Named" ? { packageName: packageChange.name } : {}),
      }),
    );
    setWriting(false);
  };
  return (
    <PageColumn>
      {writing ? (
        <FeedbackComposer original={BLANK} kind="post" packageField={packageField} submitLabel="Post" onCancel={() => setWriting(false)} onSubmit={post} />
      ) : (
        <Row py="0" borderBottomWidth={0}>
          <RowAction onPress={() => setWriting(true)}>New post</RowAction>
        </Row>
      )}
      <Posts key={Option.getOrElse(maybeToken, () => "signed out")} maybeToken={maybeToken} section={section} packageField={packageField} />
    </PageColumn>
  );
}

function Posts({
  maybeToken,
  section,
  packageField,
}: {
  readonly maybeToken: Option.Option<string>;
  readonly section: FeedbackCategory;
  readonly packageField: PackageField;
}) {
  const [maybeExpanded, setExpanded] = useState(Option.none<FeedbackPost["postId"]>());
  const listing = useFeedbackPosts({ maybeToken, section });
  if (Option.isSome(listing.maybeError)) return <ListProblem error={listing.maybeError.value} whatFailed="Couldn’t load posts." />;
  if (listing.loading && listing.results.length === 0) return <ListStatus />;
  return (
    <>
      {listing.results.length === 0 && (
        <Row>
          <Dim>No posts</Dim>
        </Row>
      )}
      {listing.results.map((post) => {
        const { postId } = post;
        const expanded = Option.contains(maybeExpanded, postId);
        return (
          <FeedbackEntry
            key={postId}
            kind="post"
            entry={postEntry(post)}
            packageField={packageField}
            maybeEdit={
              post.canEdit
                ? Option.some(({ title, text, packageChange }) =>
                    perform((sessionToken) =>
                      server.action(api.feedback.editPost, {
                        sessionToken,
                        postId,
                        title,
                        body: text,
                        ...sentPackage(packageChange),
                      }),
                    ),
                  )
                : Option.none()
            }
            maybeRemove={
              post.canRemove ? Option.some(() => perform((sessionToken) => server.mutation(api.feedback.deletePost, { sessionToken, postId }))) : Option.none()
            }
            vote={(vote) => perform((sessionToken) => server.mutation(api.feedback.votePost, { sessionToken, postId, vote }))}
          >
            <RowActions>
              <RowAction onPress={() => setExpanded(expanded ? Option.none() : Option.some(postId))}>{expanded ? "Hide comments" : "Comments"}</RowAction>
            </RowActions>
            {expanded && <Comments postId={postId} />}
          </FeedbackEntry>
        );
      })}
      <More listing={listing} />
    </>
  );
}

function Comments({ postId }: { readonly postId: FeedbackPost["postId"] }) {
  const [writing, setWriting] = useState(false);
  const listing = useFeedbackComments({ maybeToken: useSessionToken(), postId });
  if (Option.isSome(listing.maybeError)) return <ListProblem error={listing.maybeError.value} whatFailed="Couldn’t load comments." />;
  if (listing.loading && listing.results.length === 0) return <ListStatus />;
  return (
    <>
      {listing.results.length === 0 && <Dim>No comments</Dim>}
      {listing.results.map((comment) => {
        const { commentId } = comment;
        return (
          <FeedbackEntry
            key={commentId}
            kind="comment"
            entry={commentEntry(comment)}
            packageField={PackageField.Absent()}
            maybeEdit={
              comment.canEdit
                ? Option.some(({ text }) => perform((sessionToken) => server.mutation(api.feedback.editComment, { sessionToken, commentId, body: text })))
                : Option.none()
            }
            maybeRemove={
              comment.canRemove
                ? Option.some(() => perform((sessionToken) => server.mutation(api.feedback.deleteComment, { sessionToken, commentId })))
                : Option.none()
            }
            vote={(vote) => perform((sessionToken) => server.mutation(api.feedback.voteComment, { sessionToken, commentId, vote }))}
          >
            <></>
          </FeedbackEntry>
        );
      })}
      <More listing={listing} />
      {writing ? (
        <FeedbackComposer
          original={BLANK}
          kind="comment"
          packageField={PackageField.Absent()}
          submitLabel="Comment"
          onCancel={() => setWriting(false)}
          onSubmit={async ({ text, attemptId }) => {
            await perform((sessionToken) => server.mutation(api.feedback.createComment, { sessionToken, attemptId, postId, body: text }));
            setWriting(false);
          }}
        />
      ) : (
        <RowActions>
          <RowAction onPress={() => setWriting(true)}>Add comment</RowAction>
        </RowActions>
      )}
    </>
  );
}

function ListProblem({ error, whatFailed }: { readonly error: Error; readonly whatFailed: string }) {
  return (
    <Row>
      <ErrorText mt="0" text="left">
        {formatFailure(error, whatFailed)}
      </ErrorText>
    </Row>
  );
}

function ListStatus() {
  return (
    <Row>
      <Spinner color="color" self="flex-start" />
    </Row>
  );
}

/** The next page, or that one is on its way. Nothing after the last. */
function More({ listing: { loading, maybeLoadMore } }: { readonly listing: FeedbackPages<unknown> }) {
  if (loading) return <ListStatus />;
  return Option.match(maybeLoadMore, {
    onNone: () => <></>,
    onSome: (loadMore) => (
      <Row>
        <RowAction onPress={loadMore}>More</RowAction>
      </Row>
    ),
  });
}
