import { loadWorkflows } from "../organizationReads";
import { ErrorText, Value } from "../theme/components";
import { DenseRow, Dim, Row } from "../theme/rows";
import { Spinner } from "../theme/tamagui";
import { WEIGHT_STRONG } from "../theme/shape";
import type { OrganizationPageProps } from "./organizationTabs";
import { UNKNOWN, workflowText } from "./organizationTexts";
import { useOrganizationRead } from "./useOrganizationRead";

/** Workflows: a row per workflow installed on the organization's server, and what its tasks are doing. */
export function OrganizationWorkflows({ organization: { name } }: OrganizationPageProps) {
  const read = useOrganizationRead({ name, read: loadWorkflows });
  if (read.status === "loading") return <Row items="center" borderBottomWidth={0}><Spinner color="color" /></Row>;
  if (read.status === "failed") return <Row><ErrorText mt="0" text="left">{read.message}</ErrorText></Row>;
  if (read.answer.status === "unreadable") return <Row><Dim>{UNKNOWN}</Dim></Row>;
  if (read.answer.workflows.length === 0) return <Row><Dim>None</Dim></Row>;
  return (
    <>
      {read.answer.workflows.map((workflow) => (
        <DenseRow key={workflow.name} role="group" aria-label={`Workflow ${workflow.name}`}>
          <Value fontSize={15} fontWeight={WEIGHT_STRONG}>{workflow.name}</Value>
          <Value fontSize={14}>{workflowText(workflow)}</Value>
        </DenseRow>
      ))}
    </>
  );
}
