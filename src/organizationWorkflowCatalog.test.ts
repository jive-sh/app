import type { ConnectorAccount, ConnectorGroups, ConnectorResource } from "./organizationConnectorsData";
import { expect, test } from "bun:test";
import { Option } from "effect";
import { resourceChoices } from "./workflowResourceChoices";

const repository = { type: "repository", id: "repo", name: "org/source" };
const unrelated = { type: "board", id: "board", name: "Tickets" };
const connected = (connectionId: string, resources: ReadonlyArray<ConnectorResource>): ConnectorAccount => ({
  connectionId,
  maybeCanonicalId: Option.none(),
  maybeMethod: Option.none(),
  maybeAccountName: Option.some("Org"),
  maybeResources: Option.some(resources),
  enabled: [],
  usedBy: [],
  maybeUsedByItems: Option.none(),
  status: "Connected",
  setup: [],
  maybeFlatSteps: Option.none(),
});
const unused = { connectOptions: [], maybeRepositories: Option.none(), resourcePermissions: [] };
const groups: ConnectorGroups = {
  canConnect: true,
  maybeInstallBlocked: Option.none(),
  categories: [
    {
      kind: "git-host",
      name: "Git host",
      connectors: [
        {
          ...unused,
          mount: "gitHostGithub",
          system: "github",
          name: "GitHub",
          connectHosts: ["app"],
          resourceTypes: ["repository", "board"],
          connections: [connected("github:private", [repository, unrelated])],
        },
        { ...unused, mount: "gitHostAnother", system: "another", name: "Another host", connectHosts: [], resourceTypes: ["repository"], connections: [] },
      ],
    },
    {
      kind: "task-board",
      name: "Task board",
      connectors: [
        {
          ...unused,
          mount: "taskBoardJira",
          system: "jira",
          name: "Jira",
          connectHosts: [],
          resourceTypes: ["repository"],
          connections: [connected("jira:private", [repository])],
        },
      ],
    },
  ],
};

test("a requirement lists resources of its exact provider and type from attached connectors", () => {
  expect(resourceChoices({ maybeGroups: Option.some(groups), resource: { provider: "git-host", type: "repository" } })).toEqual({
    connectors: [{ name: "GitHub", system: "github" }],
    choices: [{ connector: "GitHub", system: "github", binding: { connectionId: "github:private", resourceId: "repo", resourceName: "org/source" } }],
  });
});
