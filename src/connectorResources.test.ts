import { expect, test } from "bun:test";
import { Option } from "effect";
import {
  asksForRequiredResource,
  enabledResourceGroups,
  enabledResources,
  formatResourcePermissionsLine,
  getDroppedResourcesText,
  getRequestedResources,
  providerResourceGroups,
  resourceKey,
  type ConnectorResourcePermission,
} from "./connectorResources";

const resourcePermission = (provider: string, resourceType: string, label: string, permissions: ReadonlyArray<string> = []): ConnectorResourcePermission => ({
  provider,
  resourceType,
  label,
  description: "",
  permissions,
});

const repositories = resourcePermission("git-host", "repository", "Repositories", ["read", "write"]);
const organizations = resourcePermission("git-host", "organization", "Organizations", ["read"]);
const pages = resourcePermission("static-site-host", "site", "Pages sites", ["deploy"]);
const resourcePermissions = [repositories, organizations, pages];
const keys = (...chosen: ReadonlyArray<ConnectorResourcePermission>) => new Set(chosen.map(resourceKey));

test("group resource permissions under their provider, in the server's order", () => {
  expect(providerResourceGroups(resourcePermissions)).toEqual([
    { provider: "git-host", name: "Git host", resources: [repositories, organizations] },
    { provider: "static-site-host", name: "Static site host", resources: [pages] },
  ]);
  expect(providerResourceGroups([])).toEqual([]);
});

test("label what a connection has as its connector declares it, and a type no longer listed by its own name", () => {
  expect(
    enabledResources({
      resourcePermissions,
      enabled: [
        { provider: "static-site-host", resourceType: "site" },
        { provider: "compute", resourceType: "worker" },
      ],
    }),
  ).toEqual([
    { provider: "static-site-host", resourceType: "site", label: "Pages sites", providerName: "Static site host", permissions: ["deploy"] },
    { provider: "compute", resourceType: "worker", label: "Worker", providerName: "Compute", permissions: [] },
  ]);
});

test("group enabled resources by provider and format their permission lines", () => {
  const groups = enabledResourceGroups({
    resourcePermissions,
    enabled: [
      { provider: "git-host", resourceType: "repository" },
      { provider: "static-site-host", resourceType: "site" },
      { provider: "git-host", resourceType: "organization" },
    ],
  });
  expect(groups).toEqual([
    {
      provider: "git-host",
      name: "Git host",
      resources: [
        { provider: "git-host", resourceType: "repository", label: "Repositories", providerName: "Git host", permissions: ["read", "write"] },
        { provider: "git-host", resourceType: "organization", label: "Organizations", providerName: "Git host", permissions: ["read"] },
      ],
    },
    {
      provider: "static-site-host",
      name: "Static site host",
      resources: [{ provider: "static-site-host", resourceType: "site", label: "Pages sites", providerName: "Static site host", permissions: ["deploy"] }],
    },
  ]);
  expect(formatResourcePermissionsLine({ label: "Repositories", permissions: ["read", "write"] })).toBe("Repositories: read, write");
  expect(formatResourcePermissionsLine({ label: "Worker", permissions: [] })).toBe("Worker");
});

test("request every checked resource in the server's order, and nothing when none is checked", () => {
  expect(getRequestedResources({ resourcePermissions, checked: keys() })).toEqual(Option.none());
  expect(getRequestedResources({ resourcePermissions, checked: keys(pages, repositories) })).toEqual(
    Option.some([
      { provider: "git-host", resourceType: "repository" },
      { provider: "static-site-host", resourceType: "site" },
    ]),
  );
  expect(getRequestedResources({ resourcePermissions, checked: new Set(["compute/worker"]) })).toEqual(Option.none());
});

test.each([
  { name: "everything it has is checked again", checked: [repositories, organizations, pages], maybeText: Option.none() },
  { name: "one is left out", checked: [repositories, pages], maybeText: Option.some("Organizations stop working, because they aren’t checked.") },
  { name: "two are left out", checked: [pages], maybeText: Option.some("Repositories and Organizations stop working, because they aren’t checked.") },
  { name: "three are left out", checked: [], maybeText: Option.some("Repositories, Organizations and Pages sites stop working, because they aren’t checked.") },
])("say what stops working when $name", ({ checked, maybeText }) => {
  const enabled = enabledResources({ resourcePermissions, enabled: resourcePermissions });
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
