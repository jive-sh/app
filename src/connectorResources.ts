import { Array as Arr, Option } from "effect";
import { connectorLabel } from "./connectorSignIn";

/**
 * The resource types a connector declares across its providers (`connectors:groups`), and which of them a sign-in asks
 * the outside system for.
 */

/** One resource type of one provider, as `connectors:startSignIn` takes it and a connection records it. */
export type RequestedResource = { readonly provider: string; readonly resourceType: string };

export interface ResourceNeededBy {
  readonly workflows: ReadonlyArray<string>;
  readonly repositories: ReadonlyArray<string>;
}

export interface ResolvedNeededBy {
  readonly workflows: ReadonlyArray<string>;
  readonly repositories: ReadonlyArray<string>;
  readonly legacy: ReadonlyArray<string>;
}

export type ConnectorResourcePermission = RequestedResource & {
  readonly label: string;
  readonly description: string;
  readonly permissions: ReadonlyArray<string>;
  readonly permissionCapabilities: Readonly<Record<string, ReadonlyArray<string>>>;
  readonly neededFor: ReadonlyArray<string>;
  readonly maybeNeededBy: Option.Option<ResourceNeededBy>;
};

export type ProviderResourceGroup = {
  readonly provider: string;
  readonly name: string;
  readonly resources: ReadonlyArray<ConnectorResourcePermission>;
};

/** A resource type a connection has, named as its connector declares it ("DNS records", under "Domain host"). */
export type EnabledResource = RequestedResource & {
  readonly label: string;
  readonly providerName: string;
  readonly permissions: ReadonlyArray<string>;
};

export type EnabledResourceGroup = {
  readonly provider: string;
  readonly name: string;
  readonly resources: ReadonlyArray<EnabledResource>;
};

export const resourceKey = ({ provider, resourceType }: RequestedResource) => `${provider}/${resourceType}`;

/** Resource types grouped under their provider, providers and resource types in the order the server lists them. */
export function providerResourceGroups(resourcePermissions: ReadonlyArray<ConnectorResourcePermission>): ReadonlyArray<ProviderResourceGroup> {
  const providers = [...new Set(resourcePermissions.map(({ provider }) => provider))];
  return providers.map((provider) => ({
    provider,
    name: connectorLabel(provider),
    resources: resourcePermissions.filter((resource) => resource.provider === provider),
  }));
}

/** The resource types a connection has, labelled as the connector declares them; one no longer listed keeps its type's name. */
export function enabledResources(input: {
  readonly resourcePermissions: ReadonlyArray<ConnectorResourcePermission>;
  readonly enabled: ReadonlyArray<RequestedResource>;
}): ReadonlyArray<EnabledResource> {
  return input.enabled.map(({ provider, resourceType }) => {
    const maybeDeclared = Arr.findFirst(input.resourcePermissions, (one) => one.provider === provider && one.resourceType === resourceType);
    return {
      provider,
      resourceType,
      providerName: connectorLabel(provider),
      label: Option.match(maybeDeclared, { onNone: () => connectorLabel(resourceType), onSome: ({ label }) => label }),
      permissions: Option.match(maybeDeclared, { onNone: () => [], onSome: ({ permissions }) => permissions }),
    };
  });
}

/** Enabled resource types grouped by provider in their order of appearance. */
export function enabledResourceGroups(input: {
  readonly resourcePermissions: ReadonlyArray<ConnectorResourcePermission>;
  readonly enabled: ReadonlyArray<RequestedResource>;
}): ReadonlyArray<EnabledResourceGroup> {
  const listed = enabledResources(input);
  const providers = [...new Set(listed.map(({ provider }) => provider))];
  return providers.map((provider) => ({
    provider,
    name: connectorLabel(provider),
    resources: listed.filter((resource) => resource.provider === provider),
  }));
}

/** One compact line for an enabled resource type and its declared permissions (`Repositories: read, write`). */
export const formatResourcePermissionsLine = (resource: { readonly label: string; readonly permissions: ReadonlyArray<string> }): string =>
  resource.permissions.length > 0 ? `${resource.label}: ${resource.permissions.join(", ")}` : resource.label;

interface CheckedResources {
  readonly resourcePermissions: ReadonlyArray<ConnectorResourcePermission>;
  readonly checked: ReadonlySet<string>;
}
/** What the next sign-in asks for: every checked resource type, in the server's order; none when no box is checked. */
export function getRequestedResources({ resourcePermissions, checked }: CheckedResources): Option.Option<ReadonlyArray<RequestedResource>> {
  const requested = resourcePermissions.filter((resource) => checked.has(resourceKey(resource)));
  return requested.length === 0 ? Option.none() : Option.some(requested.map(({ provider, resourceType }) => ({ provider, resourceType })));
}

/** "A", "A and B" or "A, B and C", none for no names. */
const joinNames = (names: ReadonlyArray<string>): Option.Option<string> =>
  Option.map(Arr.last(names), (last) => (names.length === 1 ? last : `${names.slice(0, -1).join(", ")} and ${last}`));

interface ReplacedResources {
  readonly enabled: ReadonlyArray<EnabledResource>;
  readonly requested: ReadonlyArray<RequestedResource>;
}
/**
 * The resource types the connection has that the new sign-in doesn't ask for, which stop working once its credential
 * replaces the current one: "DNS records stop working, because they aren't checked." None when none do.
 */
export function getDroppedResourcesText({ enabled, requested }: ReplacedResources): Option.Option<string> {
  const requestedKeys = new Set(requested.map(resourceKey));
  const dropped = enabled.filter((resource) => !requestedKeys.has(resourceKey(resource))).map(({ label }) => label);
  return Option.map(joinNames(dropped), (names) => `${names} stop working, because they aren’t checked.`);
}

const trimNonEmpty = (items: ReadonlyArray<string>): ReadonlyArray<string> => items.map((label) => label.trim()).filter((label) => label !== "");

/** Plain-English capability bullet strings for one declared permission name, or empty when absent. */
export function capabilitiesForPermission(resource: Pick<ConnectorResourcePermission, "permissionCapabilities">, permission: string): ReadonlyArray<string> {
  return Option.match(Option.fromUndefinedOr(resource.permissionCapabilities[permission]), {
    onNone: () => [],
    onSome: trimNonEmpty,
  });
}

/** Structured `Needed by` entries for a resource permission, falling back to legacy `neededFor` when `neededBy` is absent. */
export function resourceNeededBy(resource: Pick<ConnectorResourcePermission, "neededFor" | "maybeNeededBy">): ResolvedNeededBy {
  return Option.match(resource.maybeNeededBy, {
    onNone: () => ({ workflows: [], repositories: [], legacy: trimNonEmpty(resource.neededFor) }),
    onSome: ({ workflows, repositories }) => ({
      workflows: trimNonEmpty(workflows),
      repositories: trimNonEmpty(repositories),
      legacy: [],
    }),
  });
}

export const hasNeededBy = (needed: ResolvedNeededBy): boolean => needed.workflows.length > 0 || needed.repositories.length > 0 || needed.legacy.length > 0;

/** Resource keys that should start pre-checked on a new connection (those with at least one `Needed by` or `Needed for` entry). */
export function defaultCheckedResourceKeys(resourcePermissions: ReadonlyArray<ConnectorResourcePermission>): ReadonlySet<string> {
  return new Set(resourcePermissions.filter((resource) => hasNeededBy(resourceNeededBy(resource))).map(resourceKey));
}

/** A resource type a workflow being set up declares. `provided` when an account the organization connected already has it. */
export type WorkflowNeed = RequestedResource & { readonly workflow: string; readonly provided: boolean };

interface NeededResources {
  readonly resourcePermissions: ReadonlyArray<ConnectorResourcePermission>;
  readonly needs: ReadonlyArray<WorkflowNeed>;
}
/** The resource types with the workflows being set up named among what needs each: the organization's server knows only the installed ones. */
export function withWorkflowNeeds({ resourcePermissions, needs }: NeededResources): ReadonlyArray<ConnectorResourcePermission> {
  return resourcePermissions.map((resource) => {
    const workflows = needs.filter((need) => resourceKey(need) === resourceKey(resource)).map(({ workflow }) => workflow);
    const withWorkflows = (labels: ReadonlyArray<string>) => [...new Set([...workflows, ...labels])];
    return Option.match(resource.maybeNeededBy, {
      onNone: () => ({ ...resource, neededFor: withWorkflows(resource.neededFor) }),
      onSome: (neededBy) => ({ ...resource, maybeNeededBy: Option.some({ ...neededBy, workflows: withWorkflows(neededBy.workflows) }) }),
    });
  });
}

/**
 * What the workflows being set up can't use after this sign-in, one line for each unchecked resource type that no connected
 * account provides: "Boards won’t work for triage, because they aren’t checked."
 */
export function getUnmetNeedsTexts({ resourcePermissions, needs, checked }: NeededResources & CheckedResources): ReadonlyArray<string> {
  return resourcePermissions
    .filter((resource) => !checked.has(resourceKey(resource)))
    .flatMap((resource) => {
      const workflows = needs.filter((need) => !need.provided && resourceKey(need) === resourceKey(resource)).map(({ workflow }) => workflow);
      return Option.toArray(
        Option.map(joinNames([...new Set(workflows)]), (names) => `${resource.label} won’t work for ${names}, because they aren’t checked.`),
      );
    });
}

/**
 * What creating an organization needs of its Git host and isn't checked, without which Jive's server refuses the sign-in:
 * "Creating an organization needs Repositories. Check them to continue." None while all of it is checked.
 */
export function getRequiredResourcesText({ resourcePermissions, checked }: CheckedResources): Option.Option<string> {
  const unchecked = resourcePermissions
    .filter((resource) => hasNeededBy(resourceNeededBy(resource)) && !checked.has(resourceKey(resource)))
    .map(({ label }) => label);
  return Option.map(joinNames(unchecked), (names) => `Creating an organization needs ${names}. Check them to continue.`);
}

/** Human-readable `Needed for: <labels>` sub-line for a resource permission, or none when nothing requires it. */
export function formatNeededFor(neededFor: ReadonlyArray<string>): Option.Option<string> {
  const labels = trimNonEmpty(neededFor);
  return labels.length === 0 ? Option.none() : Option.some(`Needed for: ${labels.join(", ")}`);
}
