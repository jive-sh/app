import type { Place } from "./parse";

export { APPROVALS, CURRENT_VERSION, currentWorkflow, FIRST_ORGANIZATION_TAB, ORGANIZATION_TABS } from "./parse";
export type { AccountPlace, ApprovalAddress, CommunityPlace, OrganizationTab, OrganizationsPlace, Place, WorkflowFocus } from "./parse";

/** The open place on the home screen, and `go`, which opens another (on the website, a new entry in the address bar's history). */
export interface CurrentPlace {
  readonly place: Place;
  /** Whether it is where the app was left, rather than where somebody went. */
  readonly restored: boolean;
  go(place: Place): void;
}
