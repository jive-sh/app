import { describe, expect, test } from "bun:test";
import { Option } from "effect";
import { APPROVALS, currentWorkflow, pathOfPlace, placeOfUrl, type OrganizationTab, type Place, type WorkflowFocus } from "./parse";

const inTab = (name: string, tab: OrganizationTab): Place => ({
  page: "organization",
  name,
  tab,
  maybeConnector: Option.none(),
  maybeWorkflow: Option.none(),
});
const atConnector = (name: string, connector: string): Place => ({
  page: "organization",
  name,
  tab: "connectors",
  maybeConnector: Option.some(connector),
  maybeWorkflow: Option.none(),
});
const atWorkflow = (focus: WorkflowFocus): Place => ({
  page: "organization",
  name: "jive-sh",
  tab: "workflows",
  maybeConnector: Option.none(),
  maybeWorkflow: Option.some(focus),
});
const element = (key: string) => ({ maybeElement: Option.some(key) });

describe("the place an address names", () => {
  test.each<{ readonly name: string; readonly place: Place; readonly path: string }>([
    { name: "Sessions", place: { page: "linkedDevices" }, path: "/" },
    { name: "Approvals", place: APPROVALS, path: "/approvals" },
    {
      name: "a request to approve an action",
      place: { page: "approvals", maybeRequest: Option.some({ organization: "a b&c", challengeId: "tfa_1" }) },
      path: "/approvals?organization=a%20b%26c&request=tfa_1",
    },
    { name: "Keychain", place: { page: "keychain" }, path: "/keychain" },
    { name: "Preferences", place: { page: "preferences" }, path: "/preferences" },
    { name: "Profile", place: { page: "profile" }, path: "/profile" },
    { name: "Organizations", place: { page: "organizations" }, path: "/organizations" },
    { name: "Community Workflows", place: { page: "communityWorkflows" }, path: "/community" },
    { name: "one organization", place: inTab("open-empires", "connectors"), path: "/organizations?name=open-empires" },
    { name: "one connector", place: atConnector("jive-sh", "convex"), path: "/organizations?name=jive-sh&connector=convex" },
    { name: "its billing", place: inTab("open-empires", "billing"), path: "/organizations?name=open-empires&tab=billing" },
    { name: "its teams", place: inTab("open-empires", "teams"), path: "/organizations?name=open-empires&tab=teams" },
    { name: "its settings", place: inTab("open-empires", "settings"), path: "/organizations?name=open-empires&tab=settings" },
    { name: "an organization named new", place: inTab("new", "connectors"), path: "/organizations?name=new" },
    { name: "a name with spaces and symbols", place: inTab("a b&c=d/é", "billing"), path: "/organizations?name=a%20b%26c%3Dd%2F%C3%A9&tab=billing" },
    {
      name: "a workflow, current",
      place: atWorkflow(currentWorkflow("skillRefinement")),
      path: "/organizations?name=jive-sh&tab=workflows&workflow=skillRefinement",
    },
    {
      name: "one comment on a proposal",
      place: atWorkflow({
        ...currentWorkflow("skillRefinement"),
        version: "mock/skill-refinement-proposed",
        ...element("step:judge"),
        maybeComment: Option.some("k57abc"),
      }),
      path: "/organizations?name=jive-sh&tab=workflows&workflow=skillRefinement&version=mock%2Fskill-refinement-proposed&element=step%3Ajudge&comment=k57abc",
    },
    {
      name: "an end state with spaces",
      place: atWorkflow({ ...currentWorkflow("w"), version: "pull/12", ...element("end:no candidate wins") }),
      path: "/organizations?name=jive-sh&tab=workflows&workflow=w&version=pull%2F12&element=end%3Ano%20candidate%20wins",
    },
    {
      name: "a comment on a nested sub-workflow in a proposal",
      place: atWorkflow({
        workflow: "skillRefinement",
        version: "pull/12",
        subSteps: ["a/b", "review + verify"],
        ...element("step:judge"),
        maybeComment: Option.some("c"),
      }),
      path: "/organizations?name=jive-sh&tab=workflows&workflow=skillRefinement&version=pull%2F12&subworkflow=a%2Fb&subworkflow=review%20%2B%20verify&element=step%3Ajudge&comment=c",
    },
    {
      name: "a current sub-workflow",
      place: atWorkflow({ ...currentWorkflow("parent"), subSteps: ["worker"] }),
      path: "/organizations?name=jive-sh&tab=workflows&workflow=parent&subworkflow=worker",
    },
    { name: "the new-organization form", place: { page: "newOrganization" }, path: "/organizations/new" },
  ])("$name round-trips through its address", ({ place, path }) => {
    expect(pathOfPlace(place)).toBe(path);
    expect(placeOfUrl(`https://jive.sh${path}`)).toEqual(place);
  });

  test.each<{ readonly href: string; readonly place: Place }>([
    { href: "https://jive.sh", place: { page: "linkedDevices" } },
    { href: "https://jive.sh/login?request=abc", place: { page: "linkedDevices" } },
    { href: "no address", place: { page: "linkedDevices" } },
    { href: "https://jive.sh/approvals?request=tfa_1", place: APPROVALS },
    { href: "https://jive.sh/approvals?organization=northwind&request=", place: APPROVALS },
    { href: "https://jive.sh/organizations?name=", place: { page: "organizations" } },
    { href: "https://jive.sh/organizations?other=1&name=jive-sh#top", place: inTab("jive-sh", "connectors") },
    { href: "https://jive.sh/organizations?tab=billing&name=jive-sh", place: inTab("jive-sh", "billing") },
    { href: "https://jive.sh/organizations?name=jive-sh&tab=users", place: inTab("jive-sh", "teams") },
    { href: "https://jive.sh/organizations?name=jive-sh&tab=resources", place: inTab("jive-sh", "connectors") },
    { href: "https://jive.sh/organizations?name=jive-sh&tab=else", place: inTab("jive-sh", "connectors") },
    { href: "https://jive.sh/organizations?name=jive-sh&tab=connectors&connector=convex", place: atConnector("jive-sh", "convex") },
    { href: "https://jive.sh/organizations?name=jive-sh&connector=", place: inTab("jive-sh", "connectors") },
    { href: "https://jive.sh/organizations?name=jive-sh&tab=billing&connector=convex", place: inTab("jive-sh", "billing") },
    { href: "https://jive.sh/organizations?name=jive-sh&tab=billing&workflow=w", place: inTab("jive-sh", "billing") },
    { href: "https://jive.sh/organizations?name=jive-sh&tab=workflows&workflow=&version=pull%2F12", place: inTab("jive-sh", "workflows") },
    { href: "https://jive.sh/organizations?name=jive-sh&tab=workflows&workflow=w&comment=c", place: atWorkflow(currentWorkflow("w")) },
    { href: "https://jive.sh/organizations?name=jive-sh&tab=workflows&workflow=w&version=&element=&comment=c", place: atWorkflow(currentWorkflow("w")) },
    { href: "https://jive.sh/organizations?tab=billing", place: { page: "organizations" } },
  ])("$href opens $place.page", ({ href, place }) => {
    expect(placeOfUrl(href)).toEqual(place);
  });
});
