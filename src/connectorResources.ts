import { Array as Arr, Option } from "effect";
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
  const providers = [...new Set(offers.map(({ provider }) => provider))];
  return providers.map((provider) => ({ provider, name: connectorLabel(provider), offers: offers.filter((offer) => offer.provider === provider) }));
}

/** The resource types a connection has, labelled as the connector offers them; one it no longer offers keeps its type's name. */
export function enabledResources(input: {
  readonly offers: ReadonlyArray<ConnectorOffer>;
  readonly enabled: ReadonlyArray<RequestedResource>;
}): ReadonlyArray<EnabledResource> {
  return input.enabled.map(({ provider, resourceType }) => {
    const maybeOffer = Arr.findFirst(input.offers, (one) => one.provider === provider && one.resourceType === resourceType);
    return { provider, resourceType, providerName: connectorLabel(provider), label: Option.match(maybeOffer, { onNone: () => connectorLabel(resourceType), onSome: ({ label }) => label }) };
  });
}

interface CheckedOffers {
  readonly offers: ReadonlyArray<ConnectorOffer>;
  readonly checked: ReadonlySet<string>;
}
/** What the next sign-in asks for: every checked offer, in the server's order; none when no box is checked. */
export function getRequestedResources({ offers, checked }: CheckedOffers): Option.Option<ReadonlyArray<RequestedResource>> {
  const requested = offers.filter((offer) => checked.has(resourceKey(offer)));
  return requested.length === 0 ? Option.none() : Option.some(requested.map(({ provider, resourceType }) => ({ provider, resourceType })));
}
/** `getRequestedResources` for the page that doesn't take an Option yet. */
export const requestedResources = (input: CheckedOffers) => Option.getOrUndefined(getRequestedResources(input));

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
/** `getDroppedResourcesText` for the page that doesn't take an Option yet. */
export const droppedResourcesText = (input: ReplacedResources) => Option.getOrUndefined(getDroppedResourcesText(input));

/**
 * Whether an organization's page asks its viewer to choose a resource every organization requires
 * (`organizations:requiredResources`): only an owner may choose, and only while one is still unchosen.
 */
export const asksForRequiredResource = (input: { readonly role: "owner" | "member"; readonly resources: ReadonlyArray<{ readonly chosen: boolean }> }): boolean =>
  input.role === "owner" && input.resources.some(({ chosen }) => !chosen);
