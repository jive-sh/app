import { defaultFeedbackCategory, feedbackCategoryOf, type FeedbackCategory } from "./feedbackPlaces";

/**
 * Which page of the home screen is open: under Account, Sessions, Keychain, Preferences or Profile; under Organizations, the first
 * organization, a named one, or the form for a new one. On the website it is the address, so a link opens it:
 *
 * - `/` is Account, Sessions;
 * - `/keychain` is Account, Keychain;
 * - `/preferences` is Account, Preferences;
 * - `/profile` is Account, Profile;
 * - `/organizations` is Organizations, showing the first one;
 * - `/organizations?name=<name>` is that organization's first tab;
 * - `/organizations?name=<name>&tab=<tab>` is another of its tabs (`ORGANIZATION_TABS`);
 * - `/organizations/new` is the new-organization form.
 * - `/community` is Community, Workflows.
 * - `/community/feedback` is Community, Feedback, Platform. The other sections have their own path.
 *
 * The name is a query value, never a path segment, so an organization named "new" still has an address of its own.
 */
export type AccountPlace = { readonly page: "linkedDevices" } | { readonly page: "keychain" } | { readonly page: "preferences" } | { readonly page: "profile" };

/** The tabs under one organization, in their order; the first is the one its bare address opens. */
export const ORGANIZATION_TABS = ["connectors", "workflows", "billing", "users"] as const;
export type OrganizationTab = (typeof ORGANIZATION_TABS)[number];
export const FIRST_ORGANIZATION_TAB: OrganizationTab = ORGANIZATION_TABS[0];

export type OrganizationsPlace =
  | { readonly page: "organizations" }
  | { readonly page: "organization"; readonly name: string; readonly tab: OrganizationTab }
  | { readonly page: "newOrganization" };

export type CommunityPlace =
  | { readonly page: "communityWorkflows" }
  | { readonly page: "communityFeedback"; readonly section: FeedbackCategory };
export type Place = AccountPlace | OrganizationsPlace | CommunityPlace;

export const isAccountPlace = (place: Place): place is AccountPlace => place.page === "linkedDevices" || place.page === "keychain" || place.page === "preferences" || place.page === "profile";
export const isCommunityPlace = (place: Place): place is CommunityPlace => place.page === "communityWorkflows" || place.page === "communityFeedback";

const KEYCHAIN_PATH = "/keychain";
const PREFERENCES_PATH = "/preferences";
const PROFILE_PATH = "/profile";
const ORGANIZATIONS_PATH = "/organizations";
const NEW_ORGANIZATION_PATH = "/organizations/new";
const COMMUNITY_PATH = "/community";
const FEEDBACK_PATH = "/community/feedback";

function queryValue({ query, key: wanted }: { readonly query: string; readonly key: string }): string | undefined {
  return query.split("&").flatMap((pair) => {
    const [key = "", value = ""] = pair.split("=");
    return decodeURIComponent(key) === wanted ? [decodeURIComponent(value.replaceAll("+", " "))] : [];
  })[0];
}

/** The place an address names; any other path (`/`, `/login`) is Sessions. Parsed by hand, as `signInRequestLink/parse.ts` explains. */
export function placeOfUrl(href: string): Place {
  const match = /^[a-z][a-z0-9+.-]*:\/\/[^/?#]*(\/[^?#]*)?(?:\?([^#]*))?/i.exec(href);
  const path = match?.[1] ?? "/";
  if (path === KEYCHAIN_PATH) return { page: "keychain" };
  if (path === PREFERENCES_PATH) return { page: "preferences" };
  if (path === PROFILE_PATH) return { page: "profile" };
  if (path === COMMUNITY_PATH) return { page: "communityWorkflows" };
  if (path === FEEDBACK_PATH || path.startsWith(FEEDBACK_PATH + "/")) {
    return { page: "communityFeedback", section: feedbackCategoryOf(path.slice(FEEDBACK_PATH.length + 1)) };
  }
  if (path === NEW_ORGANIZATION_PATH) return { page: "newOrganization" };
  if (path !== ORGANIZATIONS_PATH) return { page: "linkedDevices" };
  const name = queryValue({ query: match?.[2] ?? "", key: "name" });
  if (name === undefined || name === "") return { page: "organizations" };
  const asked = queryValue({ query: match?.[2] ?? "", key: "tab" });
  return { page: "organization", name, tab: ORGANIZATION_TABS.find((tab) => tab === asked) ?? FIRST_ORGANIZATION_TAB };
}

export function pathOfPlace(place: Place): string {
  switch (place.page) {
    case "linkedDevices": return "/";
    case "keychain": return KEYCHAIN_PATH;
    case "preferences": return PREFERENCES_PATH;
    case "profile": return PROFILE_PATH;
    case "communityWorkflows": return COMMUNITY_PATH;
    case "communityFeedback": return place.section === defaultFeedbackCategory ? FEEDBACK_PATH : FEEDBACK_PATH + "/" + place.section;
    case "organizations": return ORGANIZATIONS_PATH;
    case "organization": return `${ORGANIZATIONS_PATH}?name=${encodeURIComponent(place.name)}${place.tab === FIRST_ORGANIZATION_TAB ? "" : `&tab=${place.tab}`}`;
    case "newOrganization": return NEW_ORGANIZATION_PATH;
  }
}
