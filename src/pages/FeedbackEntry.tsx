import { useState, type ReactNode } from "react";
import { useHoldRestart } from "../appUpdate";
import { failureOf } from "../problem";
import { ErrorText, Text } from "../theme/components";
import { Dim, Row, RowAction, RowActions, RowName, RowTop } from "../theme/rows";
import { momentText } from "./deviceTexts";
import { FeedbackComposer, type FeedbackDraft } from "./FeedbackComposer";
import { FeedbackText } from "./FeedbackText";
import { FeedbackVotes, type FeedbackVote } from "./FeedbackVotes";

export interface FeedbackEntryData extends FeedbackDraft {
  readonly author: string;
  readonly postedAt: number;
  readonly score: number;
  readonly ownVote: FeedbackVote;
}

export function FeedbackEntry({ entry, kind, allowPackage, packages, edit, remove, vote, children }: {
  readonly entry: FeedbackEntryData;
  readonly kind: "post" | "comment";
  readonly allowPackage?: boolean;
  readonly packages?: ReadonlyArray<string>;
  readonly edit?: (draft: FeedbackDraft) => Promise<void>;
  readonly remove?: () => Promise<void>;
  readonly vote: (value: FeedbackVote) => Promise<void>;
  readonly children?: ReactNode;
}) {
  const [mode, setMode] = useState<"read" | "edit" | "delete">("read");
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<string>();
  useHoldRestart(pending || mode !== "read");

  const run = async (action: () => Promise<void>) => {
    if (pending) return;
    setPending(true);
    setProblem(undefined);
    try {
      await action();
      setMode("read");
    } catch (cause) {
      setProblem(failureOf(cause));
    } finally {
      setPending(false);
    }
  };

  return (
    <Row role={kind === "post" ? "article" : "group"} aria-label={entry.author}>
      <RowTop><RowName>{entry.author}</RowName><Dim>{momentText(entry.postedAt)}</Dim></RowTop>
      {entry.packageName === undefined ? null : <Dim>{entry.packageName}</Dim>}
      {mode === "edit" && edit !== undefined ? (
        <FeedbackComposer original={entry} kind={kind} allowPackage={allowPackage} packages={packages} submitLabel="Save"
          onCancel={() => setMode("read")} onSubmit={async (draft) => { await edit(draft); setMode("read"); }} />
      ) : (
        <>
          {entry.title === undefined ? null : <RowName>{entry.title}</RowName>}
          <FeedbackText text={entry.text} />
          <FeedbackVotes score={entry.score} ownVote={entry.ownVote} pending={pending} onVote={(value) => void run(() => vote(value))} />
          {mode === "delete" && remove !== undefined ? (
            <>
              <Text>{kind === "post" ? "Delete post?" : "Delete comment?"}</Text>
              <RowActions>
                <RowAction label={"Confirm delete " + kind} onPress={() => void run(remove)}>Delete</RowAction>
                <RowAction onPress={() => setMode("read")}>Cancel</RowAction>
              </RowActions>
            </>
          ) : (
            <RowActions>
              {edit === undefined ? null : <RowAction label={"Edit " + kind} onPress={() => setMode("edit")}>Edit</RowAction>}
              {remove === undefined ? null : <RowAction label={"Delete " + kind} onPress={() => setMode("delete")}>Delete</RowAction>}
            </RowActions>
          )}
        </>
      )}
      {problem === undefined ? null : <ErrorText mt="0" text="left">{problem}</ErrorText>}
      {children}
    </Row>
  );
}
