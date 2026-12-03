import type { ComponentType } from "react";
import type { OrganizationTab } from "../place";
import type { Organization } from "../session";
import { OrganizationBilling } from "./OrganizationBilling";
import { OrganizationConnectors, type ConnectorSelection } from "./OrganizationConnectors";
import { OrganizationUsers } from "./OrganizationUsers";
import { OrganizationWorkflows } from "./OrganizationWorkflows";

/** What a tab's page is given. `onLeft` is for an account that just left the organization. */
export interface OrganizationPageProps {
  readonly organization: Organization;
  readonly onLeft: () => Promise<void>;
  readonly connectorSelection?: ConnectorSelection;
  readonly onConnectorSelectionChange: (selection: ConnectorSelection) => void;
}

/** What each tab under an organization is called and shows. A tab is added here and to `ORGANIZATION_TABS`, once the server has its call. */
export const ORGANIZATION_TAB_PAGES: Readonly<Record<OrganizationTab, { readonly label: string; readonly Page: ComponentType<OrganizationPageProps> }>> = {
  connectors: { label: "Connectors", Page: OrganizationConnectors },
  workflows: { label: "Workflows", Page: OrganizationWorkflows },
  billing: { label: "Billing", Page: OrganizationBilling },
  users: { label: "Users", Page: OrganizationUsers },
};
