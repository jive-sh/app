import type { Connector } from "../organizationReads";
import { convexGroup } from "./convex";
import { githubGroup } from "./github";
import type { ConnectorGroup } from "./interface";
import { npmGroup } from "./npm";

export type { ConnectorGroup, ResourceRow } from "./interface";

/** Each kind of connector has a module; this is the one place that tells the kinds apart. */
export function connectorGroup({ connector, now }: { readonly connector: Connector; readonly now: number }): ConnectorGroup {
  switch (connector.kind) {
    case "github": return githubGroup(connector);
    case "npm": return npmGroup({ connector, now });
    case "convex": return convexGroup(connector);
  }
}
