import { useRef, useState } from "react";
import { api } from "@jive-sh/server-client";
import { withoutRestart } from "../appUpdate";
import { useLiveQuery } from "../liveQueries";
import { addDependency, useDependencyAdditions, useInstallAvailability, type DependencyCommit } from "../organizationDependenciesData";
import { useOrganizationConnectorGroups, type ConnectorGroups } from "../organizationConnectorsData";
import { ORGANIZATION_DEPENDENCY_ADD_ENABLED } from "../organizationDependencyAdd";
import { useInstalledWorkflows, useWorkflowCatalog, workflowPrefix, type InstalledWorkflowBinding, type WorkflowSummary } from "../organizationWorkflowsData";
import { failureOf } from "../problem";
import { ActionButton, ErrorText, Value } from "../theme/components";
import { Dropdown, type DropdownOption } from "../theme/Dropdown";
import { Dim, Row, RowName } from "../theme/rows";
import { Spinner, XStack, YStack } from "../theme/tamagui";
import { AddConnector, CommitLink } from "./AddConnector";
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
  const connectors = useOrganizationConnectorGroups({ organization, enabled: ORGANIZATION_DEPENDENCY_ADD_ENABLED });
  const groups = connectors.status === "success" ? connectors.data : undefined;
  const canAdd = ORGANIZATION_DEPENDENCY_ADD_ENABLED && groups?.canConnect === true;
  const showAdd = canAdd && adding;
  const availability = useInstallAvailability(organization, groups, showAdd);
  const publicIndex = useLiveQuery(api.packageIndex.list, showAdd ? { kind: "workflow" } : "skip");
  const catalog = useWorkflowCatalog({ name, enabled: showAdd });
  const snapshot = read.status === "success" && read.data?.status === "read" ? read.data : undefined;
  const workflows = snapshot?.workflows ?? [];
  const chosen = workflows.find(({ name }) => name === selected) ?? workflows[0];
  const bindings = snapshot?.resourceBindings?.filter(({ workflow }) => workflow === chosen?.name);
  const inFlight = useRef(false);
  const [receipt, setReceipt] = useState<DependencyCommit>();
  const additions = useDependencyAdditions({ organization, enabled: showAdd && receipt !== undefined });
  const deployed = receipt !== undefined && additions.status === "success" && additions.data.get(receipt.package)?.deployed === true;
  const close = () => {
    if (inFlight.current) return;
    setAdding(false);
    setReceipt(undefined);
  };
  const install = async ({ packageName }: { readonly packageName: string }) => {
    if (inFlight.current) return;
    inFlight.current = true;
    try {
      setReceipt(await withoutRestart(() => addDependency({ organization, name: packageName })));
    } finally {
      inFlight.current = false;
    }
  };

  const options: DropdownOption[] = workflows.map((workflow) => ({
    key: "workflow:" + workflow.name,
    label: workflow.name,
    selected: !showAdd && workflow.name === chosen?.name,
    onPress: () => { setSelected(workflow.name); setOpen(false); close(); },
  }));
  if (canAdd) options.push({
    key: "add-workflow", label: addLabel, selected: showAdd,
    onPress: () => { setAdding(true); setOpen(false); },
  });

  const back = () => setConnector(undefined);
  const packages = publicIndex.status === "success" ? publicIndex.data.filter(({ name }) => name.startsWith(workflowPrefix)).map(({ name, npmUrl }) =>
    (catalog.status === "success" ? catalog.data.packages.find((item) => item.name === name) : undefined) ??
    { name, npmUrl, version: null, status: "pending" as const, workflows: [] }) : undefined;
  return <>
    {options.length > 0 ? <Dropdown label="Organization workflow" listLabel="Organization workflows"
      shown={showAdd && connector !== undefined ? "+ Add connector" : showAdd || (canAdd && chosen === undefined) ? addLabel : chosen?.name ?? "Workflows"}
      open={open} onToggle={() => {
        if (connector !== undefined || inFlight.current) return;
        if (canAdd && chosen === undefined && !showAdd) setAdding(true);
        else setOpen(!open);
      }} options={options} /> : null}
    {showAdd && receipt !== undefined && !open ? <YStack px="4" py="3" gap="3">
      <RowName>{receipt.package}</RowName>
      <Value>{deployed ? "Deployed" : "Deploying"}</Value>
      <CommitLink commit={receipt} />
      <ActionButton emphasis="secondary" size="small" onPress={close}>Close</ActionButton>
    </YStack> : showAdd ? <>
      <YStack display={!open && connector === undefined && receipt === undefined ? "flex" : "none"}>
        <WorkflowSetup packages={packages} canManage={canAdd} groups={groups}
          catalogProblem={publicIndex.status === "error" ? failureOf(publicIndex.error) : undefined}
          onConnector={setConnector} onCancel={close} onAdd={install} availability={availability} />
      </YStack>
      {connector !== undefined ? groups?.canConnect === true ?
        <AddConnector organization={organization} groups={groups.categories} initialKind={connector.kind}
          availability={availability} cancelLabel={"Back to " + connector.workflowLabel} onCancel={back} onConnected={back} /> : <Row>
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
        const account = connector?.connections.find(({ connectionId }) => connectionId === binding.connection);
        const resource = account?.resources.find(({ type, id }) => type === binding.type && id === binding.instance);
        const accountLabel = (connector?.connections.length ?? 0) > 1 && account?.accountName ? " · " + account.accountName : "";
        return <Value key={binding.resource}>{connector === undefined ? UNKNOWN
          : "✓ " + connector.name + accountLabel + (resource === undefined ? " · Resource unavailable" : " · " + resource.name)}</Value>;
      })}
  </YStack>;
}
