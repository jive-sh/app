import { expect, test } from "bun:test";
import { Option } from "effect";
import {
  asksForRequiredResource,
  enabledResources,
  getDroppedResourcesText,
  getRequestedResources,
  offerGroups,
  resourceKey,
  type ConnectorOffer,
} from "./connectorResources";

const offer = (provider: string, resourceType: string, label: string): ConnectorOffer => ({ provider, resourceType, label, description: "", permissions: [] });
const repositories = offer("git-host", "repository", "Repositories");
const organizations = offer("git-host", "organization", "Organizations");
const pages = offer("static-site-host", "site", "Pages sites");
const offers = [repositories, organizations, pages];
const keys = (...chosen: ReadonlyArray<ConnectorOffer>) => new Set(chosen.map(resourceKey));

test("group offers under their provider's name, in the server's order", () => {
  expect(offerGroups(offers)).toEqual([
    { provider: "git-host", name: "Git host", offers: [repositories, organizations] },
    { provider: "static-site-host", name: "Static site host", offers: [pages] },
  ]);
  expect(offerGroups([])).toEqual([]);
});

test("label what a connection has as its connector offers it, and a type no longer offered by its own name", () => {
  expect(
    enabledResources({
      offers,
      enabled: [
        { provider: "static-site-host", resourceType: "site" },
        { provider: "compute", resourceType: "worker" },
      ],
    }),
  ).toEqual([
    { provider: "static-site-host", resourceType: "site", label: "Pages sites", providerName: "Static site host" },
    { provider: "compute", resourceType: "worker", label: "Worker", providerName: "Compute" },
  ]);
});

test("request every checked offer in the server's order, and nothing when none is checked", () => {
  expect(getRequestedResources({ offers, checked: keys() })).toEqual(Option.none());
  expect(getRequestedResources({ offers, checked: keys(pages, repositories) })).toEqual(
    Option.some([
      { provider: "git-host", resourceType: "repository" },
      { provider: "static-site-host", resourceType: "site" },
    ]),
  );
  expect(getRequestedResources({ offers, checked: new Set(["compute/worker"]) })).toEqual(Option.none());
});

test.each([
  { name: "everything it has is checked again", checked: [repositories, organizations, pages], maybeText: Option.none() },
  { name: "one is left out", checked: [repositories, pages], maybeText: Option.some("Organizations stop working, because they aren’t checked.") },
  { name: "two are left out", checked: [pages], maybeText: Option.some("Repositories and Organizations stop working, because they aren’t checked.") },
  { name: "three are left out", checked: [], maybeText: Option.some("Repositories, Organizations and Pages sites stop working, because they aren’t checked.") },
])("say what stops working when $name", ({ checked, maybeText }) => {
  const enabled = enabledResources({ offers, enabled: offers });
  expect(getDroppedResourcesText({ enabled, requested: checked })).toEqual(maybeText);
});

test.each([
  { name: "an owner, with the infrastructure repository unchosen", role: "owner" as const, chosen: false, asks: true },
  { name: "an owner, with it chosen", role: "owner" as const, chosen: true, asks: false },
  { name: "a member, with it unchosen", role: "member" as const, chosen: false, asks: false },
])("the organization's page asks $name: $asks", ({ role, chosen, asks }) => {
  expect(asksForRequiredResource({ role, resources: [{ chosen }] })).toBe(asks);
});

test("an organization with no required resources asks nothing", () => {
  expect(asksForRequiredResource({ role: "owner", resources: [] })).toBe(false);
});
