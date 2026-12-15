import { describe, expect, test } from "bun:test";
import { isAccountPlace, pathOfPlace, placeOfUrl, type Place } from "./parse";

describe("the place an address names", () => {
  test.each([
    { name: "Profile", path: "/profile" },
    { name: "Keychain", path: "/keychain" },
  ])("$name stays in Account even with organization parameters in the link", ({ path }) => {
    const place = placeOfUrl(`https://jive.sh${path}?name=acme&tab=connectors`);
    expect(isAccountPlace(place)).toBe(true);
    expect(pathOfPlace(place)).toBe(path);
  });

  test.each<{ readonly name: string; readonly place: Place; readonly path: string }>([
    { name: "Sessions", place: { page: "linkedDevices" }, path: "/" },
    { name: "Keychain", place: { page: "keychain" }, path: "/keychain" },
    { name: "Preferences", place: { page: "preferences" }, path: "/preferences" },
    { name: "Profile", place: { page: "profile" }, path: "/profile" },
    { name: "Organizations", place: { page: "organizations" }, path: "/organizations" },
    { name: "Community Workflows", place: { page: "communityWorkflows" }, path: "/community" },
    { name: "one organization", place: { page: "organization", name: "open-empires", tab: "connectors" }, path: "/organizations?name=open-empires" },
    { name: "its billing", place: { page: "organization", name: "open-empires", tab: "billing" }, path: "/organizations?name=open-empires&tab=billing" },
    { name: "an organization named new", place: { page: "organization", name: "new", tab: "connectors" }, path: "/organizations?name=new" },
    { name: "a name with spaces and symbols", place: { page: "organization", name: "a b&c=d/é", tab: "billing" }, path: "/organizations?name=a%20b%26c%3Dd%2F%C3%A9&tab=billing" },
    { name: "a workflow, current", place: { page: "organization", name: "jive-sh", tab: "workflows", workflow: { workflow: "skillRefinement", version: "current" } }, path: "/organizations?name=jive-sh&tab=workflows&workflow=skillRefinement" },
    {
      name: "one comment on a proposal",
      place: { page: "organization", name: "jive-sh", tab: "workflows", workflow: { workflow: "skillRefinement", version: "mock/skill-refinement-proposed", element: "step:judge", comment: "k57abc" } },
      path: "/organizations?name=jive-sh&tab=workflows&workflow=skillRefinement&version=mock%2Fskill-refinement-proposed&element=step%3Ajudge&comment=k57abc",
    },
    { name: "an end state with spaces", place: { page: "organization", name: "jive-sh", tab: "workflows", workflow: { workflow: "w", version: "pull/12", element: "end:no candidate wins" } }, path: "/organizations?name=jive-sh&tab=workflows&workflow=w&version=pull%2F12&element=end%3Ano%20candidate%20wins" },
    {
      name: "a comment on a nested sub-workflow in a proposal",
      place: { page: "organization", name: "jive-sh", tab: "workflows", workflow: { workflow: "skillRefinement", version: "pull/12", subSteps: ["a/b", "review + verify"], element: "step:judge", comment: "c" } },
      path: "/organizations?name=jive-sh&tab=workflows&workflow=skillRefinement&version=pull%2F12&subworkflow=a%2Fb&subworkflow=review%20%2B%20verify&element=step%3Ajudge&comment=c",
    },
    {
      name: "a current sub-workflow",
      place: { page: "organization", name: "jive-sh", tab: "workflows", workflow: { workflow: "parent", version: "current", subSteps: ["worker"] } },
      path: "/organizations?name=jive-sh&tab=workflows&workflow=parent&subworkflow=worker",
    },
    { name: "the new-organization form", place: { page: "newOrganization" }, path: "/organizations/new" },
  ])("$name round-trips through its address", ({ place, path }) => {
    expect(pathOfPlace(place)).toBe(path);
    expect(placeOfUrl(`https://jive.sh${path}`)).toEqual(place);
  });

  test.each([
    { href: "https://jive.sh", place: { page: "linkedDevices" } },
    { href: "https://jive.sh/login?request=abc", place: { page: "linkedDevices" } },
    { href: "https://jive.sh/organizations?name=", place: { page: "organizations" } },
    { href: "https://jive.sh/organizations?other=1&name=jive-sh#top", place: { page: "organization", name: "jive-sh", tab: "connectors" } },
    { href: "https://jive.sh/organizations?tab=billing&name=jive-sh", place: { page: "organization", name: "jive-sh", tab: "billing" } },
    { href: "https://jive.sh/organizations?name=jive-sh&tab=resources", place: { page: "organization", name: "jive-sh", tab: "connectors" } },
    { href: "https://jive.sh/organizations?name=jive-sh&tab=else", place: { page: "organization", name: "jive-sh", tab: "connectors" } },
    { href: "https://jive.sh/organizations?name=jive-sh&tab=billing&workflow=w", place: { page: "organization", name: "jive-sh", tab: "billing" } },
    { href: "https://jive.sh/organizations?name=jive-sh&tab=workflows&workflow=w&comment=c", place: { page: "organization", name: "jive-sh", tab: "workflows", workflow: { workflow: "w", version: "current" } } },
    { href: "https://jive.sh/organizations?tab=billing", place: { page: "organizations" } },
  ])("$href opens $place.page", ({ href, place }) => {
    expect(placeOfUrl(href)).toEqual(place as Place);
  });
});
