import { useState } from "react";
import { useOrganizationConnectorGroups, type ConnectorGroups } from "../organizationConnectorsData";
import { ORGANIZATION_DEPENDENCY_ADD_ENABLED } from "../organizationDependencyAdd";
import { useInstalledWorkflows, useWorkflowCatalog, workflowPrefix, type InstalledWorkflowBinding, type WorkflowSummary } from "../organizationWorkflowsData";
import { failureOf } from "../problem";
import { ActionButton, ErrorText, Value } from "../theme/components";
import { Dropdown, type DropdownOption } from "../theme/Dropdown";
import { Dim, Row } from "../theme/rows";
import { Spinner, XStack, YStack } from "../theme/tamagui";
import { AddConnector } from "./AddConnector";
import type { OrganizationPageProps } from "./organizationTabs";
import { UNKNOWN } from "./organizationTexts";
import { WorkflowSetup } from "./WorkflowSetup";

const addLabel = "+ Add workflow";

export function OrganizationWorkflows({ organization }: OrganizationPageProps) {
  const { name } = organization;
  const read = useInstalledWorkflows(name);
  const [selected, setSelected] = useState<string>();
  const [open, setOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const [connector, setConnector] = useState<{ readonly kind: string; readonly workflowLabel: string }>();
  const showAdd = ORGANIZATION_DEPENDENCY_ADD_ENABLED && adding;
  const catalog = useWorkflowCatalog({ name, enabled: showAdd });
  const snapshot = read.status === "success" && read.data?.status === "read" ? read.data : undefined;
  const workflows = snapshot?.workflows ?? [];
  const chosen = workflows.find(({ name }) => name === selected) ?? workflows[0];
  const bindings = snapshot?.resourceBindings?.filter(({ workflow }) => workflow === chosen?.name);
  const connectors = useOrganizationConnectorGroups({ organization, enabled: showAdd || (bindings?.length ?? 0) > 0 });
  const groups = connectors.status === "success" ? connectors.data : undefined;

  const options: DropdownOption[] = workflows.map((workflow) => ({
    key: "workflow:" + workflow.name,
    label: workflow.name,
    selected: !showAdd && workflow.name === chosen?.name,
    onPress: () => { setSelected(workflow.name); setOpen(false); setAdding(false); },
  }));
  if (ORGANIZATION_DEPENDENCY_ADD_ENABLED) options.push({
    key: "add-workflow", label: addLabel, selected: showAdd,
    onPress: () => { setAdding(true); setOpen(false); },
  });

  const back = () => setConnector(undefined);
  const packages = catalog.status === "success" ? catalog.data.packages.filter(({ name }) => name.startsWith(workflowPrefix)) : undefined;
  return <>
    {options.length > 0 ? <Dropdown label="Organization workflow" listLabel="Organization workflows"
      shown={showAdd && connector !== undefined ? "+ Add connector" : showAdd ? addLabel : chosen?.name ?? "Workflows"}
      open={open} onToggle={() => { if (connector === undefined) setOpen(!open); }} options={options} /> : null}
    {showAdd ? <>
      <YStack display={!open && connector === undefined ? "flex" : "none"}>
        <WorkflowSetup packages={packages} canManage={catalog.status === "success" && catalog.data.canManage} groups={groups}
          catalogProblem={catalog.status === "error" ? failureOf(catalog.error) : connectors.status === "error" ? failureOf(connectors.error) : undefined}
          onConnector={setConnector} onCancel={() => setAdding(false)} />
      </YStack>
      {connector !== undefined ? groups?.canConnect === true ?
        <AddConnector organization={organization} groups={groups.categories} initialKind={connector.kind}
          cancelLabel={"Back to " + connector.workflowLabel} onCancel={back} onConnected={back} /> : <Row>
          <Dim>{groups === undefined ? "Connectors unavailable" : "Owners only"}</Dim>
          <ActionButton emphasis="secondary" size="small" onPress={back}>{"Back to " + connector.workflowLabel}</ActionButton>
        </Row> : null}
    </> : open ? null : read.status === "error" ? <Row><ErrorText mt="0" text="left">{failureOf(read.error)}</ErrorText></Row>
      : read.status === "pending" || read.data === null ? <Row items="center" borderBottomWidth={0}><Spinner color="color" /></Row>
        : read.data.status === "unreadable" ? <Row><Dim>{UNKNOWN}</Dim></Row>
          : chosen === undefined ? <Row><Dim>None</Dim></Row>
            : <InstalledWorkflow workflow={chosen} bindings={bindings} groups={groups} />}
  </>;
}

function InstalledWorkflow({ workflow, bindings, groups }: {
  readonly workflow: WorkflowSummary;
  readonly bindings?: readonly InstalledWorkflowBinding[];
  readonly groups?: ConnectorGroups;
}) {
  return <YStack role="group" aria-label={"Workflow " + workflow.name} px="4" py="3" gap="2">
    <Dim>Tasks</Dim>
    <XStack gap="4" flexWrap="wrap">
      <Value>{workflow.running.toLocaleString("en-US")} running</Value>
      <Value>{workflow.waiting.toLocaleString("en-US")} waiting</Value>
    </XStack>
    <Dim>Ended</Dim>
    {workflow.ends.length === 0 ? <Value>None</Value> : workflow.ends.map(({ name, count }) =>
      <Value key={name}>{name} · {count.toLocaleString("en-US")}</Value>)}
    <Dim>Uses</Dim>
    {bindings === undefined ? <Value>{UNKNOWN}</Value> : bindings.length === 0 ? <Value>No connectors</Value>
      : bindings.map((binding) => {
        const candidates = groups?.categories.find(({ kind }) => kind === binding.provider)?.connectors ?? [];
        const connector = candidates.find(({ connections }) => connections.some(({ connectionId }) => connectionId === binding.connection));
        const resource = connector?.connections.find(({ connectionId }) => connectionId === binding.connection)?.resources
          .find(({ type, id }) => type === binding.type && id === binding.instance);
        return <Value key={binding.resource}>{connector === undefined ? UNKNOWN
          : "✓ " + connector.name + (resource === undefined ? " · Resource unavailable" : " · " + resource.name)}</Value>;
      })}
  </YStack>;
}
