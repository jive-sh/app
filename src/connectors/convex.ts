import type { Connector } from "../organizationReads";
import { noneRows, stateText, type ConnectorGroup } from "./interface";

/** Convex: the organization's server, Managed or Self-hosted, and its address. */
export function convexGroup({ state, resources: { server } }: Extract<Connector, { kind: "convex" }>): ConnectorGroup {
  const connected = state === "connected";
  return {
    name: "Convex",
    state: stateText({ connected, yes: "Connected", no: "Not connected" }),
    rows: server === undefined ? noneRows(connected) : [{ key: "server", value: server.hosting === "managed" ? "Managed" : "Self-hosted", detail: server.url }],
  };
}
