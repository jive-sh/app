import { SpendingLimit } from "@jive-sh/workflow-platform";
import { Option } from "effect";
import { useState } from "react";
import { ignore } from "../ignore";
import { setOrganizationSpendingLimit, useOrganizationSpendingLimit } from "../organizationWorkflowView";
import { formatFailure, userError } from "../problem";
import type { Organization } from "../session";
import { ErrorText, SmallButton, TextField, Value } from "../theme/components";
import { drawSome, RowProblem } from "../theme/drawSome";
import { Dim, Row, RowName } from "../theme/rows";
import { XStack, YStack } from "../theme/tamagui";

const heading = "Organization spending limit";
const amount = (value: number) => value.toLocaleString("en-US", { maximumSignificantDigits: 21 });
const date = (at: number) => new Date(at).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" });

/** The organization server reports the reading and decides whether it holds agent steps. */
export function OrganizationSpendingLimit({
  organization,
  canManage,
  admissionOpen,
}: {
  readonly organization: Organization;
  readonly canManage: boolean;
  readonly admissionOpen: boolean;
}) {
  const read = useOrganizationSpendingLimit(organization);
  /** What an owner is typing, none while they aren't changing the limit. */
  const [maybeDraft, setDraft] = useState(Option.none<string>());
  const [saving, setSaving] = useState(false);
  const [maybeProblem, setProblem] = useState(Option.none<string>());

  const save = async (input: string) => {
    if (saving || !canManage) return;
    const raw = input.trim();
    const limit = Number(raw);
    if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(raw) || !SpendingLimit.isValidSpendingLimit(limit)) {
      setProblem(
        Option.some(
          userError(
            "Couldn’t save the spending limit.",
            "That isn’t a valid non-negative number.",
            "Enter a non-negative number without commas and try again.",
          ),
        ),
      );
      return;
    }
    setSaving(true);
    setProblem(Option.none());
    try {
      await setOrganizationSpendingLimit(organization, limit);
      setDraft(Option.none());
    } catch (cause) {
      setProblem(Option.some(formatFailure(cause, "Couldn’t save the spending limit.")));
    } finally {
      setSaving(false);
    }
  };

  if (read._tag === "Loading") return <></>;
  if (read._tag === "Failed")
    return (
      <Row role="group" aria-label={heading}>
        <RowName>{heading}</RowName>
        <ErrorText mt="0" text="left">
          {formatFailure(read.error, "Couldn’t load the spending limit.")}
        </ErrorText>
      </Row>
    );
  const { holds } = read.data;
  const maybeLimit = Option.map(Option.fromNullOr(read.data.limit), ({ limit }) => limit);
  const typing = (draft: string) => (
    <>
      <YStack gap="2">
        <Dim>Limit</Dim>
        <TextField
          aria-label="Limit"
          value={draft}
          onChangeText={(typed: string) => setDraft(Option.some(typed))}
          keyboardType="decimal-pad"
          disabled={saving}
        />
        <XStack gap="2">
          <SmallButton
            emphasis="primary"
            disabled={saving}
            onPress={() => {
              save(draft).catch(ignore);
            }}
          >
            {saving ? "Saving…" : "Save limit"}
          </SmallButton>
          <SmallButton
            emphasis="secondary"
            disabled={saving}
            onPress={() => {
              setDraft(Option.none());
              setProblem(Option.none());
            }}
          >
            Cancel
          </SmallButton>
        </XStack>
      </YStack>
      <RowProblem maybeProblem={maybeProblem} />
    </>
  );
  return (
    <Row role="group" aria-label={heading}>
      <RowName>{heading}</RowName>
      <Value>{Option.match(maybeLimit, { onNone: () => "No spending limit set", onSome: (limit) => `Limit: ${amount(limit)}` })}</Value>
      {Option.match(Option.fromNullOr(read.data.reading), {
        onNone: () => <Dim>Waiting for the first spending reading</Dim>,
        onSome: (reading) => (
          <>
            <Value>{`Spent: ${amount(reading.used)}`}</Value>
            <Dim>
              {`Read ${date(reading.readAt)}` +
                Option.match(Option.fromUndefinedOr(reading.resetsAt), { onNone: () => "", onSome: (at) => ` · Resets ${date(at)}` })}
            </Dim>
          </>
        ),
      })}
      {drawSome(Option.fromNullOr(read.data.failedSince), ({ at }) => (
        <Dim>{`⚠ Latest reading failed · ${date(at)}`}</Dim>
      ))}
      {holds && <Value>{admissionOpen ? "⏸ New agent steps held · Code steps continue" : "⏸ Spending limit holds new agent steps"}</Value>}
      {canManage &&
        Option.match(maybeDraft, {
          onSome: typing,
          onNone: () => (
            <XStack>
              <SmallButton emphasis="secondary" onPress={() => setDraft(Option.some(Option.match(maybeLimit, { onNone: () => "", onSome: String })))}>
                {Option.isNone(maybeLimit) ? "Set spending limit" : "Change spending limit"}
              </SmallButton>
            </XStack>
          ),
        })}
    </Row>
  );
}
