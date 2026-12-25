import { hasData } from "../liveQueries";
import { useState } from "react";
import { Platform, useWindowDimensions } from "react-native";
import {
  postComment, setReaction, TAGGABLE_AGENTS, useWorkflowComments, type CommentVersion, type WorkflowComment,
} from "../organizationWorkflowView";
import { failureOf } from "../problem";
import { RevealingScrollView } from "../keyboard/RevealingScrollView";
import type { Organization } from "../session";
import { ActionButton, ErrorText, Text, TextField } from "../theme/components";
import { Dim, RowName } from "../theme/rows";
import { WEIGHT_STRONG } from "../theme/shape";
import { ScrollView, XStack, YStack } from "../theme/tamagui";
import { OVER_DIAGRAM } from "../workflowDiagram/fullscreen";

/** Wide enough for the comments to take one side of a fullscreen diagram. */
const BESIDE = 700;

/** What is typed and not yet sent, by the box it is typed in, so it survives entering or leaving fullscreen. */
export type CommentDrafts = Map<string, string>;

/** An element's key in words for its heading: `step:verifyCase` is "Step: Verify case", `end:installed` "End state: installed". */
export function elementWords(key: string): string {
  const [kind = "", ...rest] = key.split(":");
  const id = rest.join(":");
  const words = id.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();
  const named = words.charAt(0).toUpperCase() + words.slice(1);
  switch (kind) {
    case "step": return `Step: ${named}`;
    case "decision": return `Decision after ${named}`;
    case "end": return `End state: ${id}`;
    case "event": return `Start: ${named}`;
    case "line": return `Line: ${lineWords(id)}`;
    default: return key;
  }
}

/** A line's id (`step.judge.wins>step.install`) in words: "Judge, wins, to Install". */
function lineWords(id: string): string {
  const [from = "", to = ""] = id.split(">");
  const place = (part: string) => {
    const [kind = "", name = "", ...end] = part.split(".");
    const words = name.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();
    const named = kind === "end" ? `end state ${[name, ...end].join(".")}` : words.charAt(0).toUpperCase() + words.slice(1);
    return end.length > 0 && kind === "step" ? `${named}, ${end.join(".")},` : named;
  };
  return `${place(from)} to ${place(to)}`;
}

/** The text after the last "@" being typed, when it may still become an agent's name. */
const tagBeingTyped = (text: string): string | undefined => /(?:^|\s)@([a-z0-9_-]*)$/i.exec(text)?.[1];

/** A plan an agent posts waits for "yes" or 👍 (the comment-answering workflow's rule). */
const isPlan = (comment: WorkflowComment) => comment.author.kind === "agent" && comment.text.startsWith("🤖: **Plan**");

/**
 * The comments on one element of one version of a workflow, live: its conversations, each its first comment and the
 * replies, a box to reply in each and one to start a new one. An agent's post is labelled with the agent and drawn in a
 * box with a square corner, a person's in a plain one; neither rests on colour. Typing "@" offers the agents a comment
 * can tag. On a phone it is a sheet over the bottom of the page; on a wide screen, a column beside the diagram. `over`
 * is for a fullscreen diagram: the same sheet over its lower part, at the right on a wide screen, clear of its toolbar.
 */
export function CommentSheet(props: {
  readonly organization: Pick<Organization, "name" | "convexServer">;
  readonly workflow: string;
  readonly version: CommentVersion;
  readonly element: string;
  readonly label: string;
  readonly focusComment?: string;
  readonly placement: "sheet" | "side" | "over";
  readonly drafts: CommentDrafts;
  readonly onClose: () => void;
}) {
  const { width, height } = useWindowDimensions();
  const read = useWorkflowComments(props.organization, { workflow: props.workflow, version: props.version });
  const conversations = hasData(read) ? read.data.find((one) => one.element === props.element)?.conversations ?? [] : [];
  const over = props.placement === "over";
  const beside = over && width >= BESIDE;
  const Scroller = over ? RevealingScrollView : ScrollView;
  const draftOf = (conversation: string) => JSON.stringify([props.workflow, props.version, props.element, conversation]);
  const frame = over
    ? { style: { ...OVER_DIAGRAM, right: 0, bottom: 0, width: beside ? 400 : "100%", maxHeight: "70%" } as const, borderTopWidth: 2, borderLeftWidth: beside ? 2 : 0 }
    : props.placement === "sheet" ? { style: Platform.OS === "web" ? ({ position: "fixed", left: 0, right: 0, bottom: 0, zIndex: 20 } as const) : undefined, maxH: Math.round(height * 0.7), borderTopWidth: 2 }
    : {};
  return (
    <YStack role="dialog" aria-label={`Comments on ${props.label}`} bg="background" borderColor="border-color" {...frame}>
      <XStack items="center" gap="3" px="4" py="3" borderBottomWidth={1} borderColor="line-color">
        <YStack flex={1}>
          <RowName>{props.label}</RowName>
          <Dim>{props.version.kind === "current" ? "Current version" : "Proposed version"}</Dim>
        </YStack>
        <ActionButton emphasis="secondary" size="small" label="Close comments" onPress={props.onClose}>Close</ActionButton>
      </XStack>
      <Scroller>
        <YStack px="4" py="3" gap="4">
          {read._tag === "Loading" ? <Dim>Loading</Dim> : null}
          {read._tag === "Failed" ? <ErrorText mt="0" text="left">{failureOf(read.error)}</ErrorText> : null}
          {hasData(read) && conversations.length === 0 ? <Dim>No comments yet.</Dim> : null}
          {conversations.map(({ conversation, comments }) => (
            <YStack key={conversation} role="group" aria-label="Conversation" gap="2" borderBottomWidth={1} borderColor="line-color" pb="3">
              {comments.map((comment) => <CommentBubble key={comment.id} comment={comment} focused={comment.id === props.focusComment}
                onApprove={isPlan(comment) ? () => setReaction(props.organization, { comment: comment.id, emoji: "👍", on: true }) : undefined} />)}
              <Composer label="Reply" drafts={props.drafts} draft={draftOf(conversation)} onSend={(text) => postComment(props.organization, { workflow: props.workflow, version: props.version, element: props.element, conversation, text })} />
            </YStack>
          ))}
          <Composer label="New comment" drafts={props.drafts} draft={draftOf("new")} onSend={(text) => postComment(props.organization, { workflow: props.workflow, version: props.version, element: props.element, text })} />
        </YStack>
      </Scroller>
    </YStack>
  );
}

function CommentBubble({ comment, focused, onApprove }: { readonly comment: WorkflowComment; readonly focused: boolean; readonly onApprove?: () => Promise<void> }) {
  const agent = comment.author.kind === "agent";
  const seeing = comment.reactions.some((reaction) => reaction.emoji === "👀" && reaction.by.kind === "agent");
  const approvals = comment.reactions.filter((reaction) => reaction.emoji === "👍").length;
  const [approving, setApproving] = useState(false);
  return (
    <YStack role="article" aria-label={agent ? "Agent's comment" : "Comment"} gap="1" p="3" borderWidth={focused ? 3 : 1} borderColor="border-color"
      rounded={agent ? 2 : 10} ml={agent ? "3" : 0}>
      <XStack gap="2" items="center" flexWrap="wrap">
        <Text fontSize={13} fontWeight={WEIGHT_STRONG}>{comment.author.kind === "agent" ? `Agent · ${comment.author.agent}` : "Member"}</Text>
        <Dim fontSize={13}>{new Date(comment.createdAt).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}{comment.editedAt === undefined ? "" : " · edited"}</Dim>
      </XStack>
      <Text fontSize={15}>{comment.text}</Text>
      {seeing || approvals > 0 || onApprove !== undefined ? <XStack gap="3" items="center" flexWrap="wrap">
        {seeing ? <Dim fontSize={13}>👀 Agent is working on it</Dim> : null}
        {approvals > 0 ? <Dim fontSize={13}>{`👍 ${approvals}`}</Dim> : null}
        {onApprove !== undefined ? <ActionButton emphasis="secondary" size="small" disabled={approving}
          onPress={() => { setApproving(true); void onApprove().finally(() => setApproving(false)); }}>👍 Approve plan</ActionButton> : null}
      </XStack> : null}
    </YStack>
  );
}

/** A box to write a comment in, with Send; typing "@" lists the agents a comment can tag. */
function Composer({ label, drafts, draft, onSend }: {
  readonly label: string;
  readonly drafts: CommentDrafts;
  readonly draft: string;
  readonly onSend: (text: string) => Promise<unknown>;
}) {
  const [text, show] = useState(() => drafts.get(draft) ?? "");
  const setText = (next: string) => {
    drafts.set(draft, next);
    show(next);
  };
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<string>();
  const typed = tagBeingTyped(text);
  const agents = typed === undefined ? [] : TAGGABLE_AGENTS.filter((agent) => agent.startsWith(typed.toLowerCase()));
  const send = async () => {
    if (text.trim() === "" || sending) return;
    setSending(true);
    setProblem(undefined);
    try {
      await onSend(text.trim());
      setText("");
    } catch (cause) {
      setProblem(failureOf(cause));
    } finally {
      setSending(false);
    }
  };
  return (
    <YStack gap="2">
      <TextField aria-label={label} placeholder={label} render="textarea" multiline minH={64} value={text} onChangeText={setText} maxLength={8_000} disabled={sending} />
      {agents.length > 0 ? <YStack role="list" aria-label="Agents to tag" borderWidth={1} borderColor="border-color" rounded={6}>
        {agents.map((agent) => <XStack key={agent} role="button" tabIndex={0} aria-label={`Tag ${agent}`} px="3" minH={40} items="center" cursor="pointer"
          onPress={() => setText(text.replace(/@([a-z0-9_-]*)$/i, `@${agent} `))}><Text fontSize={15}>{`@${agent} · Agent`}</Text></XStack>)}
      </YStack> : null}
      {problem === undefined ? null : <ErrorText mt="0" text="left">{problem}</ErrorText>}
      <XStack><ActionButton emphasis="primary" size="small" disabled={sending || text.trim() === ""} onPress={() => void send()}>{sending ? "Sending" : "Send"}</ActionButton></XStack>
    </YStack>
  );
}
