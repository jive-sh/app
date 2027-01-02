import { Array as Arr, Option, pipe } from "effect";
import type { ConnectorGroups } from "../organizationConnectorsData";
import { useState } from "react";
import { useHoldRestart } from "../appUpdate";
import type { WorkflowNeed } from "../connectorResources";
import { connectorLabel } from "../connectorSignIn";
import { ignore } from "../ignore";
import { workflowPrefix, type DeclaredResource, type WorkflowPackage } from "../organizationWorkflowsData";
import { formatProblem } from "../problem";
import { Actions, SmallButton, Value } from "../theme/components";
import { drawSome, RowProblem } from "../theme/drawSome";
import { Dim, RowName } from "../theme/rows";
import { XStack, YStack } from "../theme/tamagui";
import { resourceChoices } from "../workflowResourceChoices";
import type { InstallAvailability } from "../organizationDependenciesData";
import { ChoiceField } from "./ConnectorField";

export const packageLabel = (name: string) => connectorLabel(name.startsWith(workflowPrefix) ? name.slice(workflowPrefix.length) : name);

/** What the form needs of a package: one Jive's catalog hasn't read yet has no workflows. */
export type OfferedPackage = Pick<WorkflowPackage, "name" | "status" | "workflows">;

/** A resource one of the package's workflows needs, and the one connector that already provides it. */
interface Need {
  readonly key: string;
  readonly workflow: string;
  readonly resource: DeclaredResource;
  readonly maybeConnector: Option.Option<{ readonly name: string; readonly system: string }>;
}

/** The kind of connector to add for the chosen workflow, and every resource type the workflow needs, of that kind or not: one account may provide several. */
export interface NeededConnector {
  readonly kind: string;
  readonly workflowLabel: string;
  readonly needs: ReadonlyArray<WorkflowNeed>;
}

export function WorkflowSetup({
  maybePackages,
  canManage,
  maybeGroups,
  maybeCatalogProblem,
  onConnector,
  onAdd,
  onCancel,
  availability,
}: {
  /** None while the public packages aren't known. */
  readonly maybePackages: Option.Option<ReadonlyArray<OfferedPackage>>;
  readonly canManage: boolean;
  readonly maybeGroups: Option.Option<ConnectorGroups>;
  readonly maybeCatalogProblem: Option.Option<string>;
  readonly onConnector: (needed: NeededConnector) => void;
  readonly onAdd: (input: { readonly packageName: string }) => Promise<void>;
  readonly onCancel: () => void;
  readonly availability: InstallAvailability;
}) {
  const [maybePackageName, setPackage] = useState(Option.none<string>());
  const [busy, setBusy] = useState(false);
  const [maybeProblem, setProblem] = useState(Option.none<string>());
  useHoldRestart("save", busy);
  const packages = Option.getOrElse(maybePackages, () => []);
  const maybeChosen = Arr.findFirst(packages, ({ name }) => Option.contains(maybePackageName, name));
  const maybeReady = Option.filter(maybeChosen, ({ status }) => status === "ready");
  const workflows = Option.match(maybeReady, { onNone: () => [], onSome: (ready) => ready.workflows });
  const needs = workflows.flatMap((workflow) =>
    workflow.resources.map((resource): Need => {
      const { connectors } = resourceChoices({ maybeGroups, resource });
      return {
        key: JSON.stringify([workflow.name, resource.name]),
        workflow: workflow.name,
        resource,
        maybeConnector: resource.connectorPresent && connectors.length === 1 ? Arr.head(connectors) : Option.none(),
      };
    }),
  );
  const workflowNeeds = needs.map(({ workflow, resource: { provider, type, connectorPresent } }) => ({
    provider,
    resourceType: type,
    workflow,
    provided: connectorPresent,
  }));
  /** The needs one connector provides, or would, stand together. */
  const sections = Arr.groupBy(needs, ({ resource, maybeConnector }) =>
    JSON.stringify([resource.provider, resource.connectorPresent, ...Option.toArray(Option.map(maybeConnector, ({ system }) => system))]),
  );
  const getBlocked = (): Option.Option<string> => {
    if (Option.isSome(maybeCatalogProblem)) return maybeCatalogProblem;
    if (Option.isNone(maybePackages)) return Option.some("Loading…");
    if (!canManage) return Option.some("Owners only");
    if (Option.isNone(maybeChosen)) return Option.some("Choose a workflow");
    if (Option.isNone(maybeGroups)) return Option.some("Loading…");
    return availability.available ? Option.none() : Option.some(availability.reason);
  };
  const maybeBlocked = getBlocked();
  const install = async () => {
    if (busy || Option.isSome(maybeBlocked) || Option.isNone(maybeChosen)) return;
    setBusy(true);
    setProblem(Option.none());
    try {
      await onAdd({ packageName: maybeChosen.value.name });
    } catch (error) {
      setProblem(formatProblem(error, "Couldn’t add this workflow."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <YStack px="4" py="3" gap="3">
      <RowName>Add workflow</RowName>
      <ChoiceField
        name="Workflow"
        value={Option.match(maybeChosen, {
          onNone: () => (Option.exists(maybePackages, (known) => known.length === 0) ? "None yet" : "Choose a workflow"),
          onSome: ({ name }) => packageLabel(name),
        })}
        options={busy ? [] : packages.map(({ name }) => ({ key: name, label: packageLabel(name) }))}
        maybeSelected={maybePackageName}
        onChoose={(name) => {
          setProblem(Option.none());
          setPackage(Option.some(name));
        }}
      />
      <>
        {needs.length > 0 ? <Dim>Needs</Dim> : Option.isSome(maybeReady) && <Dim>No connectors</Dim>}
        {Object.entries(sections).map(([key, section]) => {
          const [
            {
              resource: { provider, connectorPresent },
              maybeConnector,
            },
          ] = section;
          const kind = connectorLabel(provider);
          const add = (workflowLabel: string) => (
            <YStack maxW="58%">
              <SmallButton emphasis="secondary" disabled={busy} onPress={() => onConnector({ kind: provider, workflowLabel, needs: workflowNeeds })}>
                {"Add " + kind.toLowerCase() + " connector"}
              </SmallButton>
            </YStack>
          );
          const canAdd = !connectorPresent && canManage && Option.exists(maybeGroups, ({ canConnect }) => canConnect);
          return (
            <YStack
              key={key}
              role="group"
              aria-label={Option.match(maybeConnector, { onNone: () => kind, onSome: ({ name }) => name })}
              gap="2"
              py="2"
              borderBottomWidth={1}
              borderColor="line-color"
            >
              <XStack items="center" gap="2" justify="space-between">
                <YStack shrink={1} minW={0}>
                  <RowName>{Option.match(maybeConnector, { onNone: () => kind, onSome: ({ name }) => "✓ " + name })}</RowName>
                  <Dim>{!connectorPresent ? "No connector yet" : Option.isNone(maybeConnector) ? "Resource connection required" : kind}</Dim>
                </YStack>
                {canAdd && drawSome(maybeChosen, ({ name }) => add(packageLabel(name)))}
              </XStack>
              {section.map(({ key, workflow, resource }) => {
                const resourceLabel = connectorLabel(resource.name);
                const label = workflows.length > 1 ? workflow + " · " + resourceLabel : resourceLabel;
                const boundTo = pipe(Option.fromNullOr(resource.binding), Option.match({ onNone: () => "—", onSome: ({ resourceName }) => resourceName }));
                return (
                  <XStack key={key} items="flex-start" pl="2" gap="2">
                    <YStack flex={1} minW={0} minH={42} justify="center">
                      <Value>
                        {label} <Dim>· {connectorLabel(resource.type)}</Dim>
                      </Value>
                    </YStack>
                    <Dim mt="2">{boundTo}</Dim>
                  </XStack>
                );
              })}
            </YStack>
          );
        })}
      </>
      <Actions>
        <SmallButton
          emphasis="primary"
          disabled={busy || Option.isSome(maybeBlocked)}
          onPress={() => {
            install().catch(ignore);
          }}
        >
          {busy ? "Adding…" : "Add workflow"}
        </SmallButton>
        <SmallButton emphasis="secondary" disabled={busy} onPress={onCancel}>
          Cancel
        </SmallButton>
      </Actions>
      {drawSome(maybeBlocked, (blocked) => (
        <Dim>{blocked}</Dim>
      ))}
      <RowProblem maybeProblem={maybeProblem} />
    </YStack>
  );
}
