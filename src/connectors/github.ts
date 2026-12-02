import type { Connector } from "../organizationReads";
import { repositoryText } from "../pages/organizationTexts";
import { noneRows, stateText, type ConnectorGroup } from "./interface";

/** GitHub: its account, and the organization's repositories, which the server lists whether or not it is connected. */
export function githubGroup({ state, account, resources }: Extract<Connector, { kind: "github" }>): ConnectorGroup {
  const connected = state === "connected";
  const rows = resources.repositories.map((repository) => ({ key: repositoryText(repository), value: repositoryText(repository) }));
  return { name: "GitHub", state: stateText({ connected, yes: `Connected · ${account ?? "unknown"}`, no: "Not connected" }), rows: rows.length === 0 ? noneRows(connected) : rows };
}
