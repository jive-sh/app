import { expect, test } from "bun:test";
import type { Connector } from "../organizationReads";
import { connectorGroup } from ".";

const now = new Date(2026, 10, 30, 12, 0).getTime();
const codeRepository = { owner: "jive-sh", name: "app" };
const group = (connector: Connector) => connectorGroup({ connector, now });
const server = { hosting: "managed", url: "https://fiery-rat-314.convex.cloud" } as const;

test.each<{ readonly name: string; readonly connector: Connector; readonly state: string; readonly rows: ReadonlyArray<string> }>([
  { name: "GitHub, connected", connector: { kind: "github", state: "connected", account: "jive-sh", resources: { repositories: [] } }, state: "● Connected · jive-sh", rows: ["None"] },
  { name: "GitHub, connected, its account not known", connector: { kind: "github", state: "connected", resources: { repositories: [codeRepository] } }, state: "● Connected · unknown", rows: ["jive-sh/app"] },
  { name: "GitHub, not connected, its repositories listed", connector: { kind: "github", state: "notConnected", resources: { repositories: [codeRepository] } }, state: "○ Not connected", rows: ["jive-sh/app"] },
  { name: "GitHub, not connected, with none", connector: { kind: "github", state: "notConnected", resources: { repositories: [] } }, state: "○ Not connected", rows: [] },
  { name: "npm, connected", connector: { kind: "npm", state: "connected", resources: { packages: [{ name: "@jive-sh/server-client", codeRepository, lastProvisionedAt: new Date(2026, 10, 28, 15, 14).getTime() }] } }, state: "● Token held", rows: ["@jive-sh/server-client jive-sh/app · Ready Nov 28, 3:14 PM"] },
  { name: "npm, not connected", connector: { kind: "npm", state: "notConnected", resources: { packages: [] } }, state: "○ No token", rows: [] },
  { name: "Convex, managed", connector: { kind: "convex", state: "connected", resources: { server } }, state: "● Connected", rows: ["Managed https://fiery-rat-314.convex.cloud"] },
  { name: "Convex, self-hosted", connector: { kind: "convex", state: "connected", resources: { server: { ...server, hosting: "selfHosted" } } }, state: "● Connected", rows: ["Self-hosted https://fiery-rat-314.convex.cloud"] },
  { name: "Convex, not connected", connector: { kind: "convex", state: "notConnected", resources: {} }, state: "○ Not connected", rows: [] },
])("$name: $state", ({ connector, state, rows }) => {
  const drawn = group(connector);
  expect(drawn.state).toBe(state);
  expect(drawn.rows.map(({ value, detail }) => [value, detail].filter((part) => part !== undefined).join(" "))).toEqual([...rows]);
});
