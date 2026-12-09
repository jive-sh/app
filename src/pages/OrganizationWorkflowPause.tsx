import { useRef, useState } from "react";
import type { OrganizationServerRead } from "../organizationConnectorsData";
import { setOrganizationWorkflowPause } from "../organizationWorkflowView";
import { failureOf } from "../problem";
import type { Organization } from "../session";
import { ActionButton, ErrorText, Value } from "../theme/components";
import { Dim, Row, RowName } from "../theme/rows";
import { XStack } from "../theme/tamagui";

const heading = "Workflow admission";

export function OrganizationWorkflowPause({ organization, canManage, read }: {
  readonly organization: Organization;
  readonly canManage: boolean;
  readonly read: OrganizationServerRead<boolean>;
}) {
  const inFlight = useRef(false);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string>();
  const change = async (paused: boolean) => {
    if (!canManage || inFlight.current) return;
    inFlight.current = true;
    setSaving(true);
    setProblem(undefined);
    try {
      await setOrganizationWorkflowPause(organization, paused);
    } catch (cause) {
      setProblem(failureOf(cause));
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  };

  if (read.status === "pending") return null;
  if (read.status === "error") return <Row role="group" aria-label={heading}>
    <RowName>{heading}</RowName>
    <Dim>Workflow admission unavailable</Dim>
  </Row>;
  const paused = read.data;
  return <Row role="group" aria-label={heading}>
    <RowName>{heading}</RowName>
    <Value aria-live="polite">{paused ? "⏸ New work stopped" : "▶ New work allowed"}</Value>
    <Dim>{paused
      ? "Queued work stays in place. Running steps can finish."
      : "Stopping holds new steps and skips timer turns. Running steps can finish."}</Dim>
    {canManage ? <XStack>
      <ActionButton emphasis={paused ? "primary" : "secondary"} size="small" disabled={saving} onPress={() => void change(!paused)}>
        {saving ? "Saving…" : paused ? "Resume" : "Stop everything"}
      </ActionButton>
    </XStack> : null}
    {problem === undefined ? null : <ErrorText mt="0" text="left">{problem}</ErrorText>}
  </Row>;
}
