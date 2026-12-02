import { useState } from "react";
import { useHoldRestart } from "../appUpdate";
import { failureOf } from "../problem";
import { ErrorText, TextField } from "../theme/components";
import { Dropdown } from "../theme/Dropdown";
import { Row, RowAction, RowActions } from "../theme/rows";

export interface FeedbackDraft {
  readonly text: string;
  readonly title?: string;
  readonly packageName?: string | null | undefined;
}

export function FeedbackComposer({ original, kind, allowPackage, packages, submitLabel, onCancel, onSubmit }: {
  readonly original?: FeedbackDraft;
  readonly kind: "post" | "comment";
  readonly allowPackage?: boolean;
  readonly packages?: ReadonlyArray<string>;
  readonly submitLabel: string;
  readonly onCancel: () => void;
  readonly onSubmit: (draft: FeedbackDraft) => Promise<void>;
}) {
  const [text, setText] = useState(original?.text ?? "");
  const [title, setTitle] = useState(original?.title ?? "");
  const originalPackage = original?.packageName ?? undefined;
  const [packageName, setPackageName] = useState(originalPackage);
  const [picking, setPicking] = useState(false);
  const [working, setWorking] = useState(false);
  const [problem, setProblem] = useState<string>();
  useHoldRestart(working || text !== (original?.text ?? "") || title !== (original?.title ?? "") || packageName !== originalPackage);
  const label = kind === "post" ? "Post" : "Comment";
  const ready = text.trim() !== "" && (kind === "comment" || title.trim() !== "");

  const pick = (name: string | undefined) => {
    setPackageName(name);
    setPicking(false);
  };
  const submit = async () => {
    if (!ready || working) return;
    setProblem(undefined);
    setWorking(true);
    try {
      const chosenPackage = packageName?.trim() || undefined;
      await onSubmit({
        text,
        ...(kind === "post" ? { title } : {}),
        ...(chosenPackage === originalPackage ? {} : { packageName: chosenPackage ?? null }),
      });
    } catch (cause) {
      setProblem(failureOf(cause));
    } finally {
      setWorking(false);
    }
  };

  return (
    <Row role="group" aria-label={label}>
      {kind === "post" ? <TextField aria-label="Title" placeholder="Title" disabled={working} value={title} onChangeText={setTitle} maxLength={160} /> : null}
      {!allowPackage ? null : packages === undefined ? (
        <TextField aria-label="Package" placeholder="Package" disabled={working} value={packageName ?? ""} onChangeText={setPackageName} autoCapitalize="none" />
      ) : (
        <Dropdown label="Package" listLabel="Public packages" shown={packageName ?? "Package"}
          open={picking} onToggle={() => setPicking(!picking)} options={[
            { key: "none", label: "None", selected: packageName === undefined, onPress: () => pick(undefined) },
            ...packages.map((name) => ({ key: "package:" + name, label: name, selected: packageName === name, onPress: () => pick(name) })),
          ]} />
      )}
      <TextField aria-label={label} placeholder={label} render="textarea" multiline minH={100} disabled={working} value={text} onChangeText={setText} maxLength={kind === "post" ? 8_000 : 4_000} />
      {problem === undefined ? null : <ErrorText mt="0" text="left">{problem}</ErrorText>}
      {working ? null : (
        <RowActions>
          {ready ? <RowAction onPress={() => void submit()}>{submitLabel}</RowAction> : null}
          <RowAction onPress={onCancel}>Cancel</RowAction>
        </RowActions>
      )}
    </Row>
  );
}
