import { Option } from "effect";
import { useState } from "react";
import { useHoldRestart } from "../appUpdate";
import { ignore } from "../ignore";
import { formatFailure } from "../problem";
import { Text } from "../theme/components";
import { drawSome, RowProblem } from "../theme/drawSome";
import { Dim, Row, RowAction, RowActions, RowName, RowTop } from "../theme/rows";
import { momentText } from "./deviceTexts";
import { FeedbackComposer, type FeedbackDraft, type FeedbackKind, type FeedbackOriginal, type PackageField } from "./FeedbackComposer";
import { FeedbackText } from "./FeedbackText";
import { FeedbackVotes, type FeedbackVote } from "./FeedbackVotes";
import type { Content } from "../theme/content";

export interface FeedbackEntryData extends FeedbackOriginal {
  readonly author: string;
  readonly postedAt: number;
  readonly score: number;
  readonly ownVote: FeedbackVote;
}

export function FeedbackEntry({
  entry,
  kind,
  packageField,
  maybeEdit,
  maybeRemove,
  vote,
  children,
}: {
  readonly entry: FeedbackEntryData;
  readonly kind: FeedbackKind;
  readonly packageField: PackageField;
  /** None for an entry this account may not edit. */
  readonly maybeEdit: Option.Option<(draft: FeedbackDraft) => Promise<void>>;
  /** None for an entry this account may not delete. */
  readonly maybeRemove: Option.Option<() => Promise<void>>;
  readonly vote: (value: FeedbackVote) => Promise<void>;
  readonly children: Content;
}) {
  const [mode, setMode] = useState<"read" | "edit" | "delete">("read");
  const [pending, setPending] = useState(false);
  const [maybeProblem, setProblem] = useState(Option.none<string>());
  useHoldRestart("form", pending || mode !== "read");

  const run = async (whatFailed: string, action: () => Promise<void>) => {
    if (pending) return;
    setPending(true);
    setProblem(Option.none());
    try {
      await action();
      setMode("read");
    } catch (cause) {
      setProblem(Option.some(formatFailure(cause, whatFailed)));
    } finally {
      setPending(false);
    }
  };
  const read = () => setMode("read");

  const actions = (
    <RowActions>
      {Option.isSome(maybeEdit) && (
        <RowAction aria-label={"Edit " + kind} onPress={() => setMode("edit")}>
          Edit
        </RowAction>
      )}
      {Option.isSome(maybeRemove) && (
        <RowAction aria-label={"Delete " + kind} onPress={() => setMode("delete")}>
          Delete
        </RowAction>
      )}
    </RowActions>
  );
  const shown = (
    <>
      {kind === "post" && <RowName>{entry.title}</RowName>}
      <FeedbackText text={entry.text} />
      <FeedbackVotes
        score={entry.score}
        ownVote={entry.ownVote}
        pending={pending}
        onVote={(value) => {
          run("Couldn’t save your vote.", () => vote(value)).catch(ignore);
        }}
      />
      {Option.match(
        Option.filter(maybeRemove, () => mode === "delete"),
        {
          onNone: () => actions,
          onSome: (remove) => (
            <>
              <Text>{kind === "post" ? "Delete post?" : "Delete comment?"}</Text>
              <RowActions>
                <RowAction
                  aria-label={"Confirm delete " + kind}
                  onPress={() => {
                    run(kind === "post" ? "Couldn’t delete this post." : "Couldn’t delete this comment.", remove).catch(ignore);
                  }}
                >
                  Delete
                </RowAction>
                <RowAction onPress={read}>Cancel</RowAction>
              </RowActions>
            </>
          ),
        },
      )}
    </>
  );
  return (
    <Row role={kind === "post" ? "article" : "group"} aria-label={entry.author}>
      <RowTop>
        <RowName>{entry.author}</RowName>
        <Dim>{momentText(entry.postedAt)}</Dim>
      </RowTop>
      {drawSome(entry.maybePackageName, (packageName) => (
        <Dim>{packageName}</Dim>
      ))}
      {Option.match(
        Option.filter(maybeEdit, () => mode === "edit"),
        {
          onNone: () => shown,
          onSome: (edit) => (
            <FeedbackComposer
              original={entry}
              kind={kind}
              packageField={packageField}
              submitLabel="Save"
              onCancel={read}
              onSubmit={async (draft) => {
                await edit(draft);
                read();
              }}
            />
          ),
        },
      )}
      <RowProblem maybeProblem={maybeProblem} />
      {children}
    </Row>
  );
}
