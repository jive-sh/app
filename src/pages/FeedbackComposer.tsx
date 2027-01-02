import { Data, Option, pipe } from "effect";
import { useRef, useState } from "react";
import { useHoldRestart } from "../appUpdate";
import { ignore } from "../ignore";
import { formatFailure } from "../problem";
import { randomUuid } from "../randomUuid";
import { TextField } from "../theme/components";
import { RowProblem } from "../theme/drawSome";
import { Dropdown, type DropdownOption } from "../theme/Dropdown";
import { Row, RowAction, RowActions } from "../theme/rows";

export type FeedbackKind = "post" | "comment";

/** What a post or a comment said before somebody writes in it. A comment's title is empty. */
export interface FeedbackOriginal {
  readonly text: string;
  readonly title: string;
  readonly maybePackageName: Option.Option<string>;
}
export const BLANK: FeedbackOriginal = { text: "", title: "", maybePackageName: Option.none() };

/** What becomes of the package a post is about. */
export type PackageChange = Data.TaggedEnum<{ Kept: {}; Cleared: {}; Named: { readonly name: string } }>;
export const PackageChange = Data.taggedEnum<PackageChange>();

interface DraftContent {
  readonly text: string;
  readonly title: string;
  readonly packageChange: PackageChange;
}
export interface FeedbackDraft extends DraftContent {
  /** Names this new post or comment to the server, which makes it once however often it is sent. Changed content has another. */
  readonly attemptId: string;
}

/** How a post names its package: not at all, in words while the public ones aren't known, or as one of them. */
export type PackageField = Data.TaggedEnum<{ Absent: {}; Typed: {}; Chosen: { readonly names: ReadonlyArray<string> } }>;
export const PackageField = Data.taggedEnum<PackageField>();

const isSameText = Option.makeEquivalence<string>((left, right) => left === right);

const changeOf = (maybeBefore: Option.Option<string>, maybeAfter: Option.Option<string>): PackageChange => {
  const maybeName = pipe(
    maybeAfter,
    Option.map((name) => name.trim()),
    Option.filter((name) => name !== ""),
  );
  if (isSameText(maybeBefore, maybeName)) return PackageChange.Kept();
  return Option.match(maybeName, { onNone: () => PackageChange.Cleared(), onSome: (name) => PackageChange.Named({ name }) });
};

export function FeedbackComposer({
  original,
  kind,
  packageField,
  submitLabel,
  onCancel,
  onSubmit,
}: {
  readonly original: FeedbackOriginal;
  readonly kind: FeedbackKind;
  readonly packageField: PackageField;
  readonly submitLabel: string;
  readonly onCancel: () => void;
  readonly onSubmit: (draft: FeedbackDraft) => Promise<void>;
}) {
  const [text, setText] = useState(original.text);
  const [title, setTitle] = useState(original.title);
  const [maybePackageName, setPackageName] = useState(original.maybePackageName);
  const [picking, setPicking] = useState(false);
  const [working, setWorking] = useState(false);
  const [maybeProblem, setProblem] = useState(Option.none<string>());
  const sending = useRef(false);
  /** The id each content was sent with. The next draft has none of them: a composer closes once its draft is posted, and is one section's or one post's. */
  const attemptIds = useRef(new Map<string, string>());
  useHoldRestart("form", working || text !== original.text || title !== original.title || !isSameText(maybePackageName, original.maybePackageName));
  const label = kind === "post" ? "Post" : "Comment";
  const ready = text.trim() !== "" && (kind === "comment" || title.trim() !== "");

  const optionOf = (key: string, label: string, maybeName: Option.Option<string>): DropdownOption => ({
    key,
    label,
    maybeDetail: Option.none(),
    accent: false,
    selected: isSameText(maybePackageName, maybeName),
    onPress: () => {
      setPackageName(maybeName);
      setPicking(false);
    },
  });
  const getAttemptId = (content: DraftContent): string => {
    const key = JSON.stringify(content);
    const attemptId = Option.getOrElse(Option.fromUndefinedOr(attemptIds.current.get(key)), randomUuid);
    attemptIds.current.set(key, attemptId);
    return attemptId;
  };
  const submit = async () => {
    if (!ready || working || sending.current) return;
    sending.current = true;
    setProblem(Option.none());
    setWorking(true);
    try {
      const content = { text, title, packageChange: changeOf(original.maybePackageName, maybePackageName) };
      await onSubmit({ ...content, attemptId: getAttemptId(content) });
    } catch (cause) {
      setProblem(Option.some(formatFailure(cause, kind === "post" ? "Couldn’t save your post." : "Couldn’t save your comment.")));
    } finally {
      sending.current = false;
      setWorking(false);
    }
  };

  return (
    <Row role="group" aria-label={label}>
      {kind === "post" && <TextField aria-label="Title" placeholder="Title" disabled={working} value={title} onChangeText={setTitle} maxLength={160} />}
      {PackageField.$match(packageField, {
        Absent: () => <></>,
        Typed: () => (
          <TextField
            aria-label="Package"
            placeholder="Package"
            disabled={working}
            value={Option.getOrElse(maybePackageName, () => "")}
            onChangeText={(typed: string) => setPackageName(Option.some(typed))}
            autoCapitalize="none"
          />
        ),
        Chosen: ({ names }) => (
          <Dropdown
            label="Package"
            listLabel="Public packages"
            shown={Option.getOrElse(maybePackageName, () => "Package")}
            maybeShownDetail={Option.none()}
            open={picking}
            onToggle={() => setPicking(!picking)}
            options={[optionOf("none", "None", Option.none()), ...names.map((name) => optionOf("package:" + name, name, Option.some(name)))]}
          />
        ),
      })}
      <TextField
        aria-label={label}
        placeholder={label}
        render="textarea"
        multiline
        minH={100}
        disabled={working}
        value={text}
        onChangeText={setText}
        maxLength={kind === "post" ? 8_000 : 4_000}
      />
      <RowProblem maybeProblem={maybeProblem} />
      {!working && (
        <RowActions>
          {ready && (
            <RowAction
              onPress={() => {
                submit().catch(ignore);
              }}
            >
              {submitLabel}
            </RowAction>
          )}
          <RowAction onPress={onCancel}>Cancel</RowAction>
        </RowActions>
      )}
    </Row>
  );
}
