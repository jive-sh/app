import { Option } from "effect";
import { useRef, useState } from "react";
import { ignore } from "../ignore";
import type { LiveRead } from "../liveQueries";
import { setOrganizationWorkflowPause } from "../organizationWorkflowView";
import { formatFailure } from "../problem";
import type { Organization } from "../session";
import { ErrorText, SmallButton, Value } from "../theme/components";
import { RowProblem } from "../theme/drawSome";
import { Dim, Row, RowName } from "../theme/rows";
import { XStack } from "../theme/tamagui";

const heading = "Workflow admission";

export function OrganizationWorkflowPause({
  organization,
  canManage,
  read,
}: {
  readonly organization: Organization;
  readonly canManage: boolean;
  readonly read: LiveRead<boolean>;
}) {
  const inFlight = useRef(false);
  const [saving, setSaving] = useState(false);
  const [maybeProblem, setProblem] = useState(Option.none<string>());
  const change = async (paused: boolean) => {
    if (!canManage || inFlight.current) return;
    inFlight.current = true;
    setSaving(true);
    setProblem(Option.none());
    try {
      await setOrganizationWorkflowPause(organization, paused);
    } catch (cause) {
      setProblem(Option.some(formatFailure(cause, paused ? "Couldn’t stop new workflow work." : "Couldn’t resume workflow admission.")));
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  };

  if (read._tag === "Loading") return <></>;
  if (read._tag === "Failed")
    return (
      <Row role="group" aria-label={heading}>
        <RowName>{heading}</RowName>
        <ErrorText mt="0" text="left">
          {formatFailure(read.error, "Couldn’t load workflow admission.")}
        </ErrorText>
      </Row>
    );
  const paused = read.data;
  return (
    <Row role="group" aria-label={heading}>
      <RowName>{heading}</RowName>
      <Value aria-live="polite">{paused ? "⏸ New work stopped" : "▶ New work allowed"}</Value>
      <Dim>
        {paused ? "Queued work stays in place. Running steps can finish." : "Stopping holds new steps and skips timer turns. Running steps can finish."}
      </Dim>
      {canManage && (
        <XStack>
          <SmallButton
            emphasis={paused ? "primary" : "secondary"}
            disabled={saving}
            onPress={() => {
              change(!paused).catch(ignore);
            }}
          >
            {saving ? "Saving…" : paused ? "Resume" : "Stop everything"}
          </SmallButton>
        </XStack>
      )}
      <RowProblem maybeProblem={maybeProblem} />
    </Row>
  );
}
