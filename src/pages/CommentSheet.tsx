import { Array as Arr, Option, pipe } from "effect";
import { useHoldRestart } from "../appUpdate";
import { dataOf } from "../liveQueries";
import { useEffect, useState, type ComponentRef } from "react";
import { AccessibilityInfo, Platform, useWindowDimensions, View } from "react-native";
import { useElementRef } from "../elementRef";
import { ignore } from "../ignore";
import { postComment, setReaction, TAGGABLE_AGENTS, useWorkflowComments, type CommentVersion, type WorkflowComment } from "../organizationWorkflowView";
import { formatFailure } from "../problem";
import { RevealingScrollView } from "../keyboard/RevealingScrollView";
import type { Organization } from "../session";
import { ErrorText, SmallButton, Text, TextField } from "../theme/components";
import { drawSome, RowProblem } from "../theme/drawSome";
import { Dim, RowName } from "../theme/rows";
import { WEIGHT_STRONG } from "../theme/shape";
import { ScrollView, XStack, YStack } from "../theme/tamagui";
import { OVER_DIAGRAM } from "../workflowDiagram/fullscreen";
import { OverPage } from "./OverPage";

/** Wide enough for the comments to take one side of a fullscreen diagram. */
const BESIDE = 700;

/** What is typed and not yet sent, by the box it is typed in, so it survives entering or leaving fullscreen. */
export type CommentDrafts = Map<string, string>;

/** A name in the code's spelling as words: `verifyCase` is "Verify case". */
const wordsOf = (name: string): string => {
  const words = name.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/** An element's key in words for its heading: `step:verifyCase` is "Step: Verify case", `end:installed` "End state: installed". */
export function elementWords(key: string): string {
  const [kind = "", ...rest] = key.split(":");
  const id = rest.join(":");
  const named = wordsOf(id);
  switch (kind) {
    case "step":
      return `Step: ${named}`;
    case "decision":
      return `Decision after ${named}`;
    case "end":
      return `End state: ${id}`;
    case "event":
      return `Start: ${named}`;
    case "line":
      return `Line: ${lineWords(id)}`;
    default:
      return key;
  }
}

/** A line's id (`step.judge.wins>step.install`) in words: "Judge, wins, to Install". */
function lineWords(id: string): string {
  const [from = "", to = ""] = id.split(">");
  const place = (part: string) => {
    const [kind = "", name = "", ...end] = part.split(".");
    const named = kind === "end" ? `end state ${[name, ...end].join(".")}` : wordsOf(name);
    return end.length > 0 && kind === "step" ? `${named}, ${end.join(".")},` : named;
  };
  return `${place(from)} to ${place(to)}`;
}

/** The text after the last "@" being typed, while it may still become an agent's name. */
const getTagBeingTyped = (text: string): Option.Option<string> => Option.map(Option.fromNullOr(/(?:^|\s)@([a-z0-9_-]*)$/i.exec(text)), ([, tag = ""]) => tag);

/** A plan an agent posts waits for "yes" or 👍 (the comment-answering workflow's rule). */
const isPlan = (comment: WorkflowComment) => comment.author.kind === "agent" && comment.text.startsWith("🤖: **Plan**");

/**
 * The comments on one element of one version of a workflow, live: its conversations, each its first comment and the
 * replies, a box to reply in each and one to start a new one. An agent's post is labelled with the agent and drawn in a
 * box with a square corner, a person's in a plain one; neither rests on colour. Typing "@" offers the agents a comment
 * can tag. On a phone it is a sheet over the bottom of the page (`OverPage`); on a wide screen, a column beside the
 * diagram. `over` is for a fullscreen diagram: the same sheet over its lower part, at the right on a wide screen, clear
 * of its toolbar.
 */
export function CommentSheet({
  organization,
  workflow,
  version,
  element,
  label,
  maybeFocusComment,
  placement,
  drafts,
  onClose,
}: {
  readonly organization: Pick<Organization, "name" | "convexServer">;
  readonly workflow: string;
  readonly version: CommentVersion;
  readonly element: string;
  readonly label: string;
  /** The comment a link points at, outlined. */
  readonly maybeFocusComment: Option.Option<string>;
  readonly placement: "sheet" | "side" | "over";
  readonly drafts: CommentDrafts;
  readonly onClose: () => void;
}) {
  const { width, height } = useWindowDimensions();
  const read = useWorkflowComments(organization, { workflow, version });
  const maybeConversations = Option.map(dataOf(read), (elements) =>
    Option.match(
      Arr.findFirst(elements, (one) => one.element === element),
      { onNone: () => [], onSome: ({ conversations }) => conversations },
    ),
  );
  // The app draws a sheet the same way over its page as over a fullscreen diagram. In a browser the page's is fixed to the window.
  const over = placement === "over" || (placement === "sheet" && Platform.OS !== "web");
  const beside = over && width >= BESIDE;
  const Scroller = over ? RevealingScrollView : ScrollView;
  const draftOf = (conversation: string) => JSON.stringify([workflow, version, element, conversation]);
  const post = (maybeConversation: Option.Option<string>) => (text: string) =>
    postComment(organization, { comment: { workflow, version, element, text }, maybeConversation });
  const frame = over
    ? {
        style: { ...OVER_DIAGRAM, right: 0, bottom: 0, width: beside ? 400 : "100%", maxHeight: "70%" } as const,
        borderTopWidth: 2,
        borderLeftWidth: beside ? 2 : 0,
      }
    : placement === "sheet"
      ? { style: { position: "fixed", left: 0, right: 0, bottom: 0, zIndex: 20 } as const, maxH: Math.round(height * 0.7), borderTopWidth: 2 }
      : {};
  const sheet = (
    <YStack role="dialog" aria-label={`Comments on ${label}`} bg="background" borderColor="border-color" {...frame}>
      <XStack items="center" gap="3" px="4" py="3" borderBottomWidth={1} borderColor="line-color">
        <SheetTitle label={label} version={version} />
        <SmallButton emphasis="secondary" aria-label="Close comments" onPress={onClose}>
          Close
        </SmallButton>
      </XStack>
      <Scroller>
        <YStack px="4" py="3" gap="4">
          {read._tag === "Loading" && <Dim>Loading</Dim>}
          {read._tag === "Failed" && (
            <ErrorText mt="0" text="left">
              {formatFailure(read.error, "Couldn’t load comments.")}
            </ErrorText>
          )}
          {drawSome(maybeConversations, (conversations) =>
            conversations.length === 0 ? (
              <Dim>No comments yet.</Dim>
            ) : (
              <>
                {conversations.map(({ conversation, comments }) => (
                  <YStack key={conversation} role="group" aria-label="Conversation" gap="2" borderBottomWidth={1} borderColor="line-color" pb="3">
                    {comments.map((comment) => (
                      <CommentBubble
                        key={comment.id}
                        comment={comment}
                        focused={Option.contains(maybeFocusComment, comment.id)}
                        maybeApprove={
                          isPlan(comment) ? Option.some(() => setReaction(organization, { comment: comment.id, emoji: "👍", on: true })) : Option.none()
                        }
                      />
                    ))}
                    <Composer label="Reply" drafts={drafts} draft={draftOf(conversation)} onSend={post(Option.some(conversation))} />
                  </YStack>
                ))}
              </>
            ),
          )}
          <Composer key={draftOf("new")} label="New comment" drafts={drafts} draft={draftOf("new")} onSend={post(Option.none())} />
        </YStack>
      </Scroller>
    </YStack>
  );
  return placement === "side" ? sheet : <OverPage onBack={onClose}>{sheet}</OverPage>;
}

/** What the comments are on. In the app a screen reader moves here from the diagram, as the comments open elsewhere on the screen. */
function SheetTitle({ label, version }: { readonly label: string; readonly version: CommentVersion }) {
  const title = useElementRef<ComponentRef<typeof View>>();
  useEffect(() => {
    const maybeTitle = title.getElement();
    if (Platform.OS !== "web" && Option.isSome(maybeTitle)) AccessibilityInfo.sendAccessibilityEvent(maybeTitle.value, "focus");
  }, [label, title]);
  return (
    <View ref={title.attach} accessible style={{ flex: 1 }}>
      <RowName>{label}</RowName>
      <Dim>{version.kind === "current" ? "Current version" : "Proposed version"}</Dim>
    </View>
  );
}

function CommentBubble({
  comment: { author, text, createdAt, maybeEditedAt, reactions },
  focused,
  maybeApprove,
}: {
  readonly comment: WorkflowComment;
  readonly focused: boolean;
  /** Approves the plan this comment is, none for any other comment. */
  readonly maybeApprove: Option.Option<() => Promise<void>>;
}) {
  const agent = author.kind === "agent";
  const seeing = reactions.some((reaction) => reaction.emoji === "👀" && reaction.by.kind === "agent");
  const approvals = reactions.filter((reaction) => reaction.emoji === "👍").length;
  const [approving, setApproving] = useState(false);
  const [maybeApproveProblem, setApproveProblem] = useState(Option.none<string>());
  return (
    <YStack
      role="article"
      aria-label={agent ? "Agent's comment" : "Comment"}
      gap="1"
      p="3"
      borderWidth={focused ? 3 : 1}
      borderColor="border-color"
      rounded={agent ? 2 : 10}
      ml={agent ? "3" : 0}
    >
      <XStack gap="2" items="center" flexWrap="wrap">
        <Text fontSize={13} fontWeight={WEIGHT_STRONG}>
          {author.kind === "agent" ? `Agent · ${author.agent}` : "Member"}
        </Text>
        <Dim fontSize={13}>
          {new Date(createdAt).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}
          {Option.isSome(maybeEditedAt) && " · edited"}
        </Dim>
      </XStack>
      <Text fontSize={15}>{text}</Text>
      {(seeing || approvals > 0 || Option.isSome(maybeApprove)) && (
        <XStack gap="3" items="center" flexWrap="wrap">
          {seeing && <Dim fontSize={13}>👀 Agent is working on it</Dim>}
          {approvals > 0 && <Dim fontSize={13}>{`👍 ${approvals}`}</Dim>}
          {drawSome(maybeApprove, (approve) => (
            <SmallButton
              emphasis="secondary"
              disabled={approving}
              onPress={() => {
                setApproving(true);
                setApproveProblem(Option.none());
                approve()
                  .catch((cause) => setApproveProblem(Option.some(formatFailure(cause, "Couldn’t approve this plan."))))
                  .finally(() => setApproving(false));
              }}
            >
              👍 Approve plan
            </SmallButton>
          ))}
        </XStack>
      )}
      <RowProblem maybeProblem={maybeApproveProblem} />
    </YStack>
  );
}

/** A box to write a comment in, with Send; typing "@" lists the agents a comment can tag. */
function Composer({
  label,
  drafts,
  draft,
  onSend,
}: {
  readonly label: string;
  readonly drafts: CommentDrafts;
  readonly draft: string;
  readonly onSend: (text: string) => Promise<unknown>;
}) {
  const [text, show] = useState(() => Option.getOrElse(Option.fromUndefinedOr(drafts.get(draft)), () => ""));
  const setText = (next: string) => {
    drafts.set(draft, next);
    show(next);
  };
  const [sending, setSending] = useState(false);
  const [maybeProblem, setProblem] = useState(Option.none<string>());
  useHoldRestart("form", sending || text !== "");
  const agents = pipe(
    getTagBeingTyped(text),
    Option.match({ onNone: () => [], onSome: (typed) => TAGGABLE_AGENTS.filter((agent) => agent.startsWith(typed.toLowerCase())) }),
  );
  const send = async () => {
    if (text.trim() === "" || sending) return;
    setSending(true);
    setProblem(Option.none());
    try {
      await onSend(text.trim());
      setText("");
    } catch (cause) {
      setProblem(Option.some(formatFailure(cause, label === "Reply" ? "Couldn’t send your reply." : "Couldn’t post your comment.")));
    } finally {
      setSending(false);
    }
  };
  return (
    <YStack gap="2">
      <TextField
        aria-label={label}
        placeholder={label}
        render="textarea"
        multiline
        minH={64}
        value={text}
        onChangeText={setText}
        maxLength={8_000}
        disabled={sending}
      />
      {agents.length > 0 && (
        <YStack role="list" aria-label="Agents to tag" borderWidth={1} borderColor="border-color" rounded={6}>
          {agents.map((agent) => (
            <XStack
              key={agent}
              role="button"
              tabIndex={0}
              aria-label={`Tag ${agent}`}
              px="3"
              minH={40}
              items="center"
              cursor="pointer"
              onPress={() => setText(text.replace(/@([a-z0-9_-]*)$/i, `@${agent} `))}
            >
              <Text fontSize={15}>{`@${agent} · Agent`}</Text>
            </XStack>
          ))}
        </YStack>
      )}
      <RowProblem maybeProblem={maybeProblem} />
      <XStack>
        <SmallButton
          emphasis="primary"
          disabled={sending || text.trim() === ""}
          onPress={() => {
            send().catch(ignore);
          }}
        >
          {sending ? "Sending" : "Send"}
        </SmallButton>
      </XStack>
    </YStack>
  );
}
