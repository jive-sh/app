import type { ComponentType } from "react";
import type { OrganizationTab } from "../place";
import type { Organization } from "../session";
import { OrganizationBilling } from "./OrganizationBilling";
import { OrganizationConnectors } from "./OrganizationConnectors";

/** What each tab under an organization is called and shows. A tab is added here and to `ORGANIZATION_TABS`, once the server has its call. */
export const ORGANIZATION_TAB_PAGES: Readonly<Record<OrganizationTab, { readonly label: string; readonly Page: ComponentType<{ readonly organization: Organization }> }>> = {
  connectors: { label: "Connectors", Page: OrganizationConnectors },
  billing: { label: "Billing", Page: OrganizationBilling },
};
