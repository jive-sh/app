import type { ConnectorGroups } from "../organizationConnectorsData";
import { useState } from "react";
import { useHoldRestart } from "../appUpdate";
import { connectorLabel } from "../connectorSignIn";
import { workflowPrefix, type WorkflowBinding, type WorkflowPackage } from "../organizationWorkflowsData";
import { problemOf } from "../problem";
import { ActionButton, Actions, ErrorText, Value } from "../theme/components";
import { Dim, RowName } from "../theme/rows";
import { XStack, YStack } from "../theme/tamagui";
import { bindingKey, resourceChoices } from "../workflowResourceChoices";
import { ConnectorField } from "./ConnectorField";

interface SelectedBinding extends WorkflowBinding {
  readonly workflow: string;
  readonly resource: string;
}

export const packageLabel = (name: string) => connectorLabel(name.startsWith(workflowPrefix) ? name.slice(workflowPrefix.length) : name);

export function WorkflowSetup({ packages, canManage, groups, catalogProblem, onConnector, onAdd, onCancel }: {
  readonly packages?: readonly WorkflowPackage[];
  readonly canManage: boolean;
  readonly groups?: ConnectorGroups;
  readonly catalogProblem?: string;
  readonly onConnector: (input: { readonly kind: string; readonly workflowLabel: string }) => void;
  readonly onAdd?: (input: { readonly packageName: string; readonly bindings: readonly SelectedBinding[] }) => Promise<void>;
  readonly onCancel: () => void;
}) {
  const [packageName, setPackage] = useState<string>();
  const [selected, setSelected] = useState<ReadonlyMap<string, string>>(() => new Map());
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  useHoldRestart(busy);
  const chosen = packages?.find(({ name }) => name === packageName);
  const rows = chosen?.status === "ready" ? chosen.workflows.flatMap((workflow) => workflow.resources.map((resource) => {
    const key = JSON.stringify([workflow.name, resource.name]);
    const { choices, connectors } = resourceChoices({ groups, resource });
    const explicit = selected.get(key);
    const selectedKey = explicit ?? (resource.binding === null ? undefined : bindingKey(resource.binding));
    const match = choices.find(({ binding }) => bindingKey(binding) === selectedKey) ?? (explicit === undefined && choices.length === 1 ? choices[0] : undefined);
    const connector = !resource.connectorPresent ? undefined
      : match === undefined ? (connectors.length === 1 ? connectors[0] : undefined)
        : { name: match.connector, system: match.system };
    return { key, workflow: workflow.name, resource, choices, connectors, match, connector };
  })) : [];
  const sections = new Map<string, typeof rows>();
  for (const row of rows) {
    const key = JSON.stringify([row.resource.provider, row.resource.connectorPresent, row.connector?.system]);
    const section = sections.get(key);
    if (section === undefined) sections.set(key, [row]);
    else section.push(row);
  }
  const missing = rows.find(({ resource }) => !resource.connectorPresent);
  const blocked = catalogProblem ?? (packages === undefined ? "Loading…"
    : !canManage ? "Owners only"
      : chosen === undefined ? "Choose a workflow"
        : chosen.status === "pending" ? "Checking resources…"
          : chosen.status === "unavailable" || chosen.workflows.length === 0 ? "Resources unavailable"
            : missing !== undefined ? "Connect a " + connectorLabel(missing.resource.provider).toLowerCase() + " first."
              : rows.some(({ choices }) => choices.length === 0) ? "No resource available for every requirement."
                : rows.some(({ match }) => match === undefined) ? "Choose a resource for each requirement."
                : onAdd === undefined ? "Installation unavailable" : undefined);
  const install = async () => {
    if (busy || blocked !== undefined || chosen === undefined || onAdd === undefined) return;
    const bindings: SelectedBinding[] = [];
    for (const { match, workflow, resource } of rows) {
      if (match === undefined) return;
      bindings.push({ ...match.binding, workflow, resource: resource.name });
    }
    setBusy(true);
    setProblem(undefined);
    try { await onAdd({ packageName: chosen.name, bindings }); }
    catch (error) { setProblem(problemOf(error)); }
    finally { setBusy(false); }
  };

  return <YStack px="4" py="3" gap="3">
    <RowName>Add workflow</RowName>
    <ConnectorField name="Workflow" value={chosen === undefined ? packages?.length === 0 ? "None yet" : "Choose a workflow" : packageLabel(chosen.name)}
      options={busy ? [] : packages?.map(({ name }) => ({ key: name, label: packageLabel(name) })) ?? []} selected={packageName}
      onChoose={(name) => { setProblem(undefined); setSelected(new Map()); setPackage(name); }} />
    {rows.length > 0 ? <Dim>Needs</Dim> : chosen?.status === "ready" ? <Dim>No connectors</Dim> : null}
    {[...sections].map(([key, section]) => {
      const first = section[0]!;
      const kind = connectorLabel(first.resource.provider);
      const connected = first.resource.connectorPresent;
      const connector = first.connector;
      const heading = connector?.name ?? kind;
      return <YStack key={key} role="group" aria-label={heading} gap="2" py="2" borderBottomWidth={1} borderColor="line-color">
        <XStack items="center" gap="2" justify="space-between">
          <YStack shrink={1} minW={0}>
            <RowName>{connector === undefined ? kind : "✓ " + connector.name}</RowName>
            <Dim>{!connected ? "No connector yet" : connector === undefined ? "Choose a connector resource" : kind}</Dim>
          </YStack>
          {!connected && canManage && groups?.canConnect === true && chosen !== undefined ? <YStack maxW="58%">
            <ActionButton emphasis="secondary" size="small" disabled={busy} onPress={() => onConnector({ kind: first.resource.provider, workflowLabel: packageLabel(chosen.name) })}>
              {"Add " + kind.toLowerCase() + " connector"}
            </ActionButton>
          </YStack> : null}
        </XStack>
        {section.map(({ key, workflow, resource, match, choices, connectors }) => {
          const resourceLabel = connectorLabel(resource.name);
          const label = chosen !== undefined && chosen.workflows.length > 1 ? workflow + " · " + resourceLabel : resourceLabel;
          return <XStack key={key} items="flex-start" pl="2" gap="2">
            <YStack flex={1} minW={0} minH={42} justify="center">
              <Value>{label} <Dim>· {connectorLabel(resource.type)}</Dim></Value>
            </YStack>
            {connected ? <YStack flex={1} minW={0}>
              <ConnectorField name={label + " resource"} showLabel={false} value={match?.binding.resourceName ?? (choices.length === 0 ? "None available" : "Choose a resource")}
                options={busy ? [] : choices.map(({ binding, connector }) => ({
                  key: bindingKey(binding),
                  label: connectors.length > 1 ? connector + " · " + binding.resourceName : binding.resourceName,
                }))}
                selected={match === undefined ? undefined : bindingKey(match.binding)}
                onChoose={(binding) => setSelected((previous) => new Map(previous).set(key, binding))} />
            </YStack> : <Dim mt="2">—</Dim>}
          </XStack>;
        })}
      </YStack>;
    })}
    <Actions>
      <ActionButton emphasis="primary" size="small" disabled={busy || blocked !== undefined} onPress={() => { void install(); }}>
        {busy ? "Adding…" : "Add workflow"}
      </ActionButton>
      <ActionButton emphasis="secondary" size="small" disabled={busy} onPress={onCancel}>Cancel</ActionButton>
    </Actions>
    {blocked === undefined ? null : <Dim>{blocked}</Dim>}
    {problem === undefined ? null : <ErrorText mt="0" text="left">{problem}</ErrorText>}
  </YStack>;
}
