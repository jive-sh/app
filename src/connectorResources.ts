import { Array as Arr, Option } from "effect";
import { connectorLabel } from "./connectorSignIn";

/**
 * The resource types a connector declares across its providers (`connectors:groups`), and which of them a sign-in asks
 * the outside system for.
 */

/** One resource type of one provider, as `connectors:startSignIn` takes it and a connection records it. */
export type RequestedResource = { readonly provider: string; readonly resourceType: string };

export type ConnectorResourcePermission = RequestedResource & {
  readonly label: string;
  readonly description: string;
  readonly permissions: ReadonlyArray<string>;
  readonly neededFor: ReadonlyArray<string>;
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
  return Option.map(Arr.last(dropped), (last) => {
    const names = dropped.length === 1 ? last : `${dropped.slice(0, -1).join(", ")} and ${last}`;
    return `${names} stop working, because they aren’t checked.`;
  });
}

/** Resource keys that should start pre-checked on a new connection (those with at least one `Needed for` label). */
export function defaultCheckedResourceKeys(resourcePermissions: ReadonlyArray<ConnectorResourcePermission>): ReadonlySet<string> {
  return new Set(resourcePermissions.filter((resource) => resource.neededFor.length > 0).map(resourceKey));
}

/** Human-readable `Needed for: <labels>` sub-line for a resource permission, or none when nothing requires it. */
export function formatNeededFor(neededFor: ReadonlyArray<string>): Option.Option<string> {
  const labels = neededFor.map((label) => label.trim()).filter((label) => label !== "");
  return labels.length === 0 ? Option.none() : Option.some(`Needed for: ${labels.join(", ")}`);
}
