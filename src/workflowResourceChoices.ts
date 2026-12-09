import type { ConnectorGroups } from "./organizationConnectorsData";
import type { DeclaredResource, WorkflowBinding } from "./organizationWorkflowsData";

export const bindingKey = (binding: WorkflowBinding): string => JSON.stringify([binding.connectionId, binding.resourceId]);

export function resourceChoices({ groups, resource }: { readonly groups: ConnectorGroups | undefined; readonly resource: DeclaredResource }) {
  const connectors = groups?.categories.find(({ kind }) => kind === resource.provider)?.connectors ?? [];
  const attached = connectors.filter(({ connections, resourceTypes }) => connections.length > 0 && resourceTypes.includes(resource.type));
  const choices = attached.flatMap((connector) => connector.connections.flatMap((connection) =>
    (connection.resources ?? []).filter(({ type }) => type === resource.type).map(({ id, name }) => ({
      connector: connector.name,
      system: connector.system,
      binding: { connectionId: connection.connectionId, resourceId: id, resourceName: name },
    }))));
  return { connectors: attached.map(({ name, system }) => ({ name, system })), choices };
}
