import type { ConnectorGroups } from "./organizationConnectorsData";
import { expect, test } from "bun:test";
import { resourceChoices } from "./workflowResourceChoices";

const repository = { type: "repository", id: "repo", name: "org/source" };
const unrelated = { type: "board", id: "board", name: "Tickets" };
const groups: ConnectorGroups = { canConnect: true, categories: [
  { kind: "git-host", name: "Git host", connectors: [
    { mount: "gitHostGithub", system: "github", name: "GitHub", connect: null, connectHosts: ["app"], resourceTypes: ["repository", "board"], offers: [], connections: [
      { connectionId: "github:private", accountName: "Org", resources: [repository, unrelated], enabled: [], status: "Connected", setup: [] },
    ] },
    { mount: "gitHostAnother", system: "another", name: "Another host", connect: null, connectHosts: [], resourceTypes: ["repository"], offers: [], connections: [] },
  ] },
  { kind: "task-board", name: "Task board", connectors: [
    { mount: "taskBoardJira", system: "jira", name: "Jira", connect: null, connectHosts: [], resourceTypes: ["repository"], offers: [], connections: [
      { connectionId: "jira:private", accountName: "Org", resources: [repository], enabled: [], status: "Connected", setup: [] },
    ] },
  ] },
] };

test("a requirement lists resources of its exact provider and type from attached connectors", () => {
  expect(resourceChoices({ groups, resource: {
    name: "source", provider: "git-host", type: "repository", connectorPresent: true, binding: null,
  } })).toEqual({
    connectors: [{ name: "GitHub", system: "github" }],
    choices: [{ connector: "GitHub", system: "github", binding: { connectionId: "github:private", resourceId: "repo", resourceName: "org/source" } }],
  });
});
