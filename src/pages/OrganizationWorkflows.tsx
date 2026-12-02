import { api } from "@jive-sh/server-client";
import { useLiveQuery, useLiveSession } from "../liveQueries";
import { failureOf } from "../problem";
import { ErrorText, Value } from "../theme/components";
import { DenseRow, Dim, Row } from "../theme/rows";
import { Spinner } from "../theme/tamagui";
import { WEIGHT_STRONG } from "../theme/shape";
import type { OrganizationPageProps } from "./organizationTabs";
import { UNKNOWN, workflowText } from "./organizationTexts";

/** Workflows: a row per workflow installed on the organization's server, and what its tasks are doing. */
export function OrganizationWorkflows({ organization: { name } }: OrganizationPageProps) {
  const sessionToken = useLiveSession();
  const read = useLiveQuery(api.organizations.workflowsSnapshot, sessionToken === undefined ? "skip" : { sessionToken, name });
  if (read.status === "error") return <Row><ErrorText mt="0" text="left">{failureOf(read.error)}</ErrorText></Row>;
  if (read.status === "pending" || read.data === null) return <Row items="center" borderBottomWidth={0}><Spinner color="color" /></Row>;
  if (read.data.status === "unreadable") return <Row><Dim>{UNKNOWN}</Dim></Row>;
  if (read.data.workflows.length === 0) return <Row><Dim>None</Dim></Row>;
  return (
    <>
      {read.data.workflows.map((workflow) => (
        <DenseRow key={workflow.name} role="group" aria-label={`Workflow ${workflow.name}`}>
          <Value fontSize={15} fontWeight={WEIGHT_STRONG}>{workflow.name}</Value>
          <Value fontSize={14}>{workflowText(workflow)}</Value>
        </DenseRow>
      ))}
    </>
  );
}
