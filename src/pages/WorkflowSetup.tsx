import type { ConnectorGroups } from "../organizationConnectorsData";
import { Option } from "effect";
import { useState } from "react";
import { useHoldRestart } from "../appUpdate";
import { connectorLabel } from "../connectorSignIn";
import { workflowPrefix, type WorkflowPackage } from "../organizationWorkflowsData";
import { problemOf } from "../problem";
import { ActionButton, Actions, ErrorText, Value } from "../theme/components";
import { Dim, RowName } from "../theme/rows";
import { XStack, YStack } from "../theme/tamagui";
import { resourceChoices } from "../workflowResourceChoices";
import type { InstallAvailability } from "../organizationDependenciesData";
import { ChoiceField } from "./ConnectorField";

export const packageLabel = (name: string) => connectorLabel(name.startsWith(workflowPrefix) ? name.slice(workflowPrefix.length) : name);

export function WorkflowSetup({ packages, canManage, groups, catalogProblem, onConnector, onAdd, onCancel, availability }: {
  readonly packages?: readonly WorkflowPackage[];
  readonly canManage: boolean;
  readonly groups?: ConnectorGroups;
  readonly catalogProblem?: string;
  readonly onConnector: (input: { readonly kind: string; readonly workflowLabel: string }) => void;
  readonly onAdd?: (input: { readonly packageName: string }) => Promise<void>;
  readonly onCancel: () => void;
  readonly availability: InstallAvailability;
}) {
  const [packageName, setPackage] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  useHoldRestart(busy);
  const chosen = packages?.find(({ name }) => name === packageName);
  const rows = chosen?.status === "ready" ? chosen.workflows.flatMap((workflow) => workflow.resources.map((resource) => {
    const key = JSON.stringify([workflow.name, resource.name]);
    const { connectors } = resourceChoices({ maybeGroups: Option.fromUndefinedOr(groups), resource });
    const connector = resource.connectorPresent && connectors.length === 1 ? connectors[0] : undefined;
    return { key, workflow: workflow.name, resource, connector };
  })) : [];
  const sections = new Map<string, typeof rows>();
  for (const row of rows) {
    const key = JSON.stringify([row.resource.provider, row.resource.connectorPresent, row.connector?.system]);
    const section = sections.get(key);
    if (section === undefined) sections.set(key, [row]);
    else section.push(row);
  }
  const blocked = catalogProblem ?? (packages === undefined ? "Loading…"
    : !canManage ? "Owners only"
      : chosen === undefined ? "Choose a workflow"
        : groups === undefined ? "Loading…"
          : (!availability.available ? availability.reason : onAdd === undefined ? "Installation unavailable" : undefined));
  const install = async () => {
    if (busy || blocked !== undefined || chosen === undefined || onAdd === undefined) return;
    setBusy(true);
    setProblem(undefined);
    try { await onAdd({ packageName: chosen.name }); }
    catch (error) { setProblem(problemOf(error)); }
    finally { setBusy(false); }
  };

  return <YStack px="4" py="3" gap="3">
    <RowName>Add workflow</RowName>
    <ChoiceField name="Workflow" value={chosen === undefined ? packages?.length === 0 ? "None yet" : "Choose a workflow" : packageLabel(chosen.name)}
      options={busy ? [] : packages?.map(({ name }) => ({ key: name, label: packageLabel(name) })) ?? []} maybeSelected={Option.fromUndefinedOr(packageName)}
      onChoose={(name) => { setProblem(undefined); setPackage(name); }} />
    <>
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
              <Dim>{!connected ? "No connector yet" : connector === undefined ? "Resource connection required" : kind}</Dim>
            </YStack>
            {!connected && canManage && groups?.canConnect === true && chosen !== undefined ? <YStack maxW="58%">
              <ActionButton emphasis="secondary" size="small" disabled={busy} onPress={() => onConnector({ kind: first.resource.provider, workflowLabel: packageLabel(chosen.name) })}>
                {"Add " + kind.toLowerCase() + " connector"}
              </ActionButton>
            </YStack> : null}
          </XStack>
          {section.map(({ key, workflow, resource }) => {
            const resourceLabel = connectorLabel(resource.name);
            const label = chosen !== undefined && chosen.workflows.length > 1 ? workflow + " · " + resourceLabel : resourceLabel;
            return <XStack key={key} items="flex-start" pl="2" gap="2">
              <YStack flex={1} minW={0} minH={42} justify="center">
                <Value>{label} <Dim>· {connectorLabel(resource.type)}</Dim></Value>
              </YStack>
              <Dim mt="2">{resource.binding?.resourceName ?? "—"}</Dim>
            </XStack>;
          })}
        </YStack>;
      })}
    </>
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
