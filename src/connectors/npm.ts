import type { Connector } from "../organizationReads";
import { packageDetail } from "../pages/organizationTexts";
import { noneRows, stateText, type ConnectorGroup } from "./interface";

/** npm: a token is held, never said to work, and the packages made ready with it. */
export function npmGroup({ connector, now }: { readonly connector: Extract<Connector, { kind: "npm" }>; readonly now: number }): ConnectorGroup {
  const connected = connector.state === "connected";
  const rows = connector.resources.packages.map((one) => ({ key: one.name, value: one.name, detail: packageDetail({ ...one, now }) }));
  return { name: "npm", state: stateText({ connected, yes: "Token held", no: "No token" }), rows: rows.length === 0 ? noneRows(connected) : rows };
}
