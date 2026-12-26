import { Array as Arr, Option, pipe } from "effect";
import type { ConnectorGroups } from "./organizationConnectorsData";
import type { DeclaredResource, WorkflowBinding } from "./organizationWorkflowsData";

export const bindingKey = (binding: WorkflowBinding): string => JSON.stringify([binding.connectionId, binding.resourceId]);

export function resourceChoices({
  maybeGroups,
  resource,
}: {
  readonly maybeGroups: Option.Option<ConnectorGroups>;
  readonly resource: Pick<DeclaredResource, "provider" | "type">;
}) {
  const connectors = pipe(
    maybeGroups,
    Option.flatMap(({ categories }) => Arr.findFirst(categories, ({ kind }) => kind === resource.provider)),
    Option.match({ onNone: () => [], onSome: (category) => category.connectors }),
  );
  const attached = connectors.filter(({ connections, resourceTypes }) => connections.length > 0 && resourceTypes.includes(resource.type));
  const choices = attached.flatMap((connector) =>
    connector.connections.flatMap((connection) =>
      Option.getOrElse(connection.maybeResources, () => [])
        .filter(({ type }) => type === resource.type)
        .map(({ id, name }) => ({
          connector: connector.name,
          system: connector.system,
          binding: { connectionId: connection.connectionId, resourceId: id, resourceName: name },
        })),
    ),
  );
  return { connectors: attached.map(({ name, system }) => ({ name, system })), choices };
}
