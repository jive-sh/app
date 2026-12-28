import { hasData } from "../liveQueries";
import type { WorkflowGraph } from "@jive-sh/workflow-platform";
import { workflowWords } from "@jive-sh/workflow-platform/dashboard/words.ts";
import { useWorkflowCounts } from "../organizationWorkflowView";
import { formatFailure } from "../problem";
import type { Organization } from "../session";
import { ErrorText, Value } from "../theme/components";
import { Dim, Row, RowName } from "../theme/rows";
import { XStack } from "../theme/tamagui";
import { queuedAgentSteps } from "../workflowRuns";

const heading = "Queued for agent steps";

export function WorkflowAgentQueues({
  organization,
  workflow,
  graph,
}: {
  readonly organization: Organization;
  readonly workflow: string;
  readonly graph: WorkflowGraph;
}) {
  const read = useWorkflowCounts(organization, workflow);
  const steps = hasData(read) ? queuedAgentSteps(graph, read.data.lines) : [];
  const total = steps.reduce((sum, { queued }) => sum + queued, 0);
  return (
    <Row role="group" aria-label={heading}>
      <RowName fontSize={15}>{heading}</RowName>
      {read._tag === "Loading" ? (
        <Dim>Loading agent queues…</Dim>
      ) : read._tag === "Failed" ? (
        <ErrorText mt="0" text="left">
          {formatFailure(read.error, "Couldn’t load agent queues.")}
        </ErrorText>
      ) : total === 0 ? (
        <Value>No entries waiting for agent steps</Value>
      ) : (
        <>
          <Value>{`${total.toLocaleString("en-US")} queue ${total === 1 ? "entry" : "entries"}`}</Value>
          {steps.map(({ step, queued }) => (
            <XStack key={step} justify="space-between" gap="2" borderTopWidth={1} borderColor="line-color" pt="2">
              <Value>{workflowWords(step)}</Value>
              <Value>{`${queued.toLocaleString("en-US")} queued`}</Value>
            </XStack>
          ))}
        </>
      )}
    </Row>
  );
}
