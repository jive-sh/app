import { Option } from "effect";
import type { ComponentType } from "react";
import type { OrganizationTab, WorkflowFocus } from "../place";
import type { Organization } from "../session";
import { OrganizationBilling } from "./OrganizationBilling";
import { OrganizationConnectors, type ConnectorSelection } from "./OrganizationConnectors";
import { OrganizationUsers } from "./OrganizationUsers";
import { OrganizationWorkflows } from "./OrganizationWorkflows";

/** What a tab's page is given. `onLeft` is for an account that just left the organization. */
export interface OrganizationTabProps {
  readonly organization: Organization;
  readonly onLeft: () => Promise<void>;
  readonly maybeConnectorSelection: Option.Option<ConnectorSelection>;
  readonly onConnectorSelectionChange: (selection: ConnectorSelection) => void;
  /** The workflow open on the Workflows tab, from the page's address, and how a page opens another, or none. */
  readonly maybeWorkflowFocus: Option.Option<WorkflowFocus>;
  readonly onWorkflowFocusChange: (maybeFocus: Option.Option<WorkflowFocus>) => void;
}
/** The same for the page that doesn't take Options yet. */
export interface OrganizationPageProps extends Pick<OrganizationTabProps, "organization" | "onLeft" | "onConnectorSelectionChange"> {
  readonly connectorSelection?: ConnectorSelection;
}
const Connectors = ({ organization, onLeft, maybeConnectorSelection, onConnectorSelectionChange }: OrganizationTabProps) => (
  <OrganizationConnectors organization={organization} onLeft={onLeft} connectorSelection={Option.getOrUndefined(maybeConnectorSelection)}
    onConnectorSelectionChange={onConnectorSelectionChange} />
);
const Workflows = ({ organization, maybeWorkflowFocus, onWorkflowFocusChange }: OrganizationTabProps) => (
  <OrganizationWorkflows organization={organization} maybeFocus={maybeWorkflowFocus} onFocusChange={onWorkflowFocusChange}
    layout={(selector, content) => <>{selector}{content}</>} />
);

/** What each tab under an organization is called and shows. A tab is added here and to `ORGANIZATION_TABS`, once the server has its call. */
export const ORGANIZATION_TAB_PAGES: Readonly<Record<OrganizationTab, { readonly label: string; readonly Page: ComponentType<OrganizationTabProps> }>> = {
  connectors: { label: "Connectors", Page: Connectors },
  workflows: { label: "Workflows", Page: Workflows },
  billing: { label: "Billing", Page: OrganizationBilling },
  users: { label: "Users", Page: OrganizationUsers },
};
