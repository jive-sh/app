import { connectorLabel } from "./connectorSignIn";

/**
 * The resources a connector's page offers as checkboxes: one per resource type of each provider the connector
 * implements (`offers` in `connectors:groups`), and which of them a sign-in asks the outside system for.
 */

/** One resource type of one provider, as `connectors:startSignIn` takes it and a connection records it. */
export type RequestedResource = { readonly provider: string; readonly resourceType: string };

export type ConnectorOffer = RequestedResource & {
  readonly label: string;
  readonly description: string;
  readonly permissions: ReadonlyArray<string>;
};

export type OfferGroup = { readonly provider: string; readonly name: string; readonly offers: ReadonlyArray<ConnectorOffer> };

/** A resource type a connection has, named as its connector offers it ("DNS records", under "Domain host"). */
export type EnabledResource = RequestedResource & { readonly label: string; readonly providerName: string };

export const resourceKey = ({ provider, resourceType }: RequestedResource) => `${provider}/${resourceType}`;

/** The offers under their provider's name ("Git host"), providers and offers in the order the server lists them. */
export function offerGroups(offers: ReadonlyArray<ConnectorOffer>): ReadonlyArray<OfferGroup> {
  const groups = new Map<string, { provider: string; name: string; offers: Array<ConnectorOffer> }>();
  for (const offer of offers) {
    const group = groups.get(offer.provider) ?? { provider: offer.provider, name: connectorLabel(offer.provider), offers: [] };
    groups.set(offer.provider, group);
    group.offers.push(offer);
  }
  return [...groups.values()];
}

/** The resource types a connection has, labelled as the connector offers them; one it no longer offers keeps its type's name. */
export function enabledResources(input: {
  readonly offers: ReadonlyArray<ConnectorOffer>;
  readonly enabled: ReadonlyArray<RequestedResource>;
}): ReadonlyArray<EnabledResource> {
  return input.enabled.map(({ provider, resourceType }) => {
    const offer = input.offers.find((one) => one.provider === provider && one.resourceType === resourceType);
    return { provider, resourceType, providerName: connectorLabel(provider), label: offer?.label ?? connectorLabel(resourceType) };
  });
}

/** What the next sign-in asks for: every checked offer, in the server's order; undefined when no box is checked. */
export function requestedResources(input: {
  readonly offers: ReadonlyArray<ConnectorOffer>;
  readonly checked: ReadonlySet<string>;
}): ReadonlyArray<RequestedResource> | undefined {
  const requested = input.offers.filter((offer) => input.checked.has(resourceKey(offer)));
  return requested.length === 0 ? undefined : requested.map(({ provider, resourceType }) => ({ provider, resourceType }));
}

/**
 * The resource types the connection has that the new sign-in doesn't ask for, which stop working once its credential
 * replaces the current one: "DNS records stop working, because they aren't checked." Undefined when none do.
 */
export function droppedResourcesText(input: {
  readonly enabled: ReadonlyArray<EnabledResource>;
  readonly requested: ReadonlyArray<RequestedResource>;
}): string | undefined {
  const requestedKeys = new Set(input.requested.map(resourceKey));
  const dropped = input.enabled.filter((resource) => !requestedKeys.has(resourceKey(resource))).map(({ label }) => label);
  if (dropped.length === 0) return undefined;
  const names = dropped.length === 1 ? dropped[0] : `${dropped.slice(0, -1).join(", ")} and ${dropped.at(-1)}`;
  return `${names} stop working, because they aren’t checked.`;
}

/**
 * Whether an organization's page asks its viewer to choose a resource every organization requires
 * (`organizations:requiredResources`): only an owner may choose, and only while one is still unchosen.
 */
export const asksForRequiredResource = (input: { readonly role: "owner" | "member"; readonly resources: ReadonlyArray<{ readonly chosen: boolean }> }): boolean =>
  input.role === "owner" && input.resources.some(({ chosen }) => !chosen);
