import { SpendingLimit } from "@jive-sh/workflow-platform";
import { useState } from "react";
import { setOrganizationSpendingLimit, useOrganizationSpendingLimit } from "../organizationWorkflowView";
import { failureOf } from "../problem";
import type { Organization } from "../session";
import { ActionButton, ErrorText, TextField, Value } from "../theme/components";
import { Dim, Row, RowName } from "../theme/rows";
import { XStack, YStack } from "../theme/tamagui";

const heading = "Organization spending limit";
const amount = (value: number) => value.toLocaleString("en-US", { maximumSignificantDigits: 21 });
const date = (at: number) => new Date(at).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" });

/** The organization server reports the reading and decides whether it holds agent steps. */
export function OrganizationSpendingLimit({ organization, canManage, admissionOpen }: {
  readonly organization: Organization;
  readonly canManage: boolean;
  readonly admissionOpen: boolean;
}) {
  const read = useOrganizationSpendingLimit(organization);
  const [draft, setDraft] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string>();
  const edit = canManage && draft !== undefined;

  const save = async (input: string) => {
    if (saving || !canManage) return;
    const raw = input.trim();
    const limit = Number(raw);
    if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(raw) || !SpendingLimit.isValidSpendingLimit(limit)) {
      setProblem("Enter a non-negative number without commas.");
      return;
    }
    setSaving(true);
    setProblem(undefined);
    try {
      await setOrganizationSpendingLimit(organization, limit);
      setDraft(undefined);
    } catch (cause) {
      setProblem(failureOf(cause));
    } finally {
      setSaving(false);
    }
  };

  if (read.status === "pending") return null;
  if (read.status === "error") return <Row role="group" aria-label={heading}>
    <RowName>{heading}</RowName><Dim>Spending limit unavailable</Dim>
  </Row>;
  const { limit, reading, failedSince, holds } = read.data;
  return <Row role="group" aria-label={heading}>
    <RowName>{heading}</RowName>
    <Value>{limit === null ? "No spending limit set" : `Limit: ${amount(limit.limit)}`}</Value>
    {reading === null ? <Dim>Waiting for the first spending reading</Dim> : <>
      <Value>{`Spent: ${amount(reading.used)}`}</Value>
      <Dim>{`Read ${date(reading.readAt)}${reading.resetsAt === undefined ? "" : ` · Resets ${date(reading.resetsAt)}`}`}</Dim>
    </>}
    {failedSince === null ? null : <Dim>{`⚠ Latest reading failed · ${date(failedSince.at)}`}</Dim>}
    {holds ? <Value>{admissionOpen ? "⏸ New agent steps held · Code steps continue" : "⏸ Spending limit holds new agent steps"}</Value> : null}
    {!canManage ? null : edit ? <YStack gap="2">
      <Dim>Limit</Dim>
      <TextField aria-label="Limit" value={draft} onChangeText={setDraft} keyboardType="decimal-pad" disabled={saving} />
      <XStack gap="2">
        <ActionButton emphasis="primary" size="small" disabled={saving} onPress={() => void save(draft)}>
          {saving ? "Saving…" : "Save limit"}
        </ActionButton>
        <ActionButton emphasis="secondary" size="small" disabled={saving} onPress={() => { setDraft(undefined); setProblem(undefined); }}>Cancel</ActionButton>
      </XStack>
    </YStack> : <XStack>
      <ActionButton emphasis="secondary" size="small" onPress={() => setDraft(limit === null ? "" : String(limit.limit))}>
        {limit === null ? "Set spending limit" : "Change spending limit"}
      </ActionButton>
    </XStack>}
    {edit && problem !== undefined ? <ErrorText mt="0" text="left">{problem}</ErrorText> : null}
  </Row>;
}
