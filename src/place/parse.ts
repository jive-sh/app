import { Array as Arr, Option, pipe } from "effect";
import { defaultFeedbackCategory, feedbackCategoryOf, type FeedbackCategory } from "./feedbackPlaces";

/**
 * Which page of the home screen is open: under Account, Sessions, Approvals, Keychain, Preferences or Profile; under Organizations,
 * the first organization, a named one, or the form for a new one. On the website it is the address, so a link opens it:
 *
 * - `/` is Account, Sessions;
 * - `/approvals` is Account, Approvals;
 * - `/approvals?organization=<name>&request=<id>` is one organization's request to approve an action;
 * - `/keychain` is Account, Keychain;
 * - `/preferences` is Account, Preferences;
 * - `/profile` is Account, Profile;
 * - `/organizations` is Organizations, showing the first one;
 * - `/organizations?name=<name>` is that organization's first tab;
 * - `/organizations?name=<name>&connector=<connector>` opens one connector on its Connectors tab;
 * - `/organizations?name=<name>&tab=<tab>` is another of its tabs (`ORGANIZATION_TABS`);
 * - `/organizations?name=<name>&tab=workflows&workflow=<workflow>` opens one of its workflows, adding
 *   `&version=<ref>` for a proposal (current without it), repeated `&subworkflow=<step>` for its path of sub-workflow
 *   steps, `&element=<key>` for an element's comments and
 *   `&comment=<id>` for one comment in them;
 * - `/organizations/new` is the new-organization form.
 * - `/community` is Community, Workflows.
 * - `/community/feedback` is Community, Feedback, Platform. The other sections have their own path.
 *
 * The name is a query value, never a path segment, so an organization named "new" still has an address of its own.
 */
export type AccountPlace =
  | { readonly page: "linkedDevices" }
  | { readonly page: "approvals"; readonly maybeRequest: Option.Option<ApprovalAddress> }
  | { readonly page: "keychain" }
  | { readonly page: "preferences" }
  | { readonly page: "profile" };

/** One request to approve an action, by the organization whose server has it. */
export interface ApprovalAddress {
  readonly organization: string;
  readonly challengeId: string;
}

/** The Approvals list, with no request open. */
export const APPROVALS: AccountPlace = { page: "approvals", maybeRequest: Option.none() };

/** The tabs under one organization, in their order; the first is the one its bare address opens. */
export const ORGANIZATION_TABS = ["connectors", "workflows", "billing", "teams", "settings"] as const;
export type OrganizationTab = (typeof ORGANIZATION_TABS)[number];
export const FIRST_ORGANIZATION_TAB: OrganizationTab = ORGANIZATION_TABS[0];

/**
 * One workflow open on the Workflows tab: the version shown (`current`, or a proposal's ref), and the element whose
 * comments are open, with the comment a link points at.
 */
export interface WorkflowFocus {
  readonly workflow: string;
  readonly version: string;
  /** Each step ID is looked up in the graph reached by the preceding step. Empty for the workflow itself. */
  readonly subSteps: ReadonlyArray<string>;
  readonly maybeElement: Option.Option<string>;
  /** Only beside an element, whose comment it is. */
  readonly maybeComment: Option.Option<string>;
}

/** The version a workflow address names when it names none. */
export const CURRENT_VERSION = "current";

/** A workflow as it is now, with nothing open in it. */
export const currentWorkflow = (workflow: string): WorkflowFocus => ({
  workflow,
  version: CURRENT_VERSION,
  subSteps: [],
  maybeElement: Option.none(),
  maybeComment: Option.none(),
});

export type OrganizationsPlace =
  | { readonly page: "organizations" }
  | {
      readonly page: "organization";
      readonly name: string;
      readonly tab: OrganizationTab;
      readonly maybeConnector: Option.Option<string>;
      readonly maybeWorkflow: Option.Option<WorkflowFocus>;
    }
  | { readonly page: "newOrganization" };

export type CommunityPlace = { readonly page: "communityWorkflows" } | { readonly page: "communityFeedback"; readonly section: FeedbackCategory };
export type Place = AccountPlace | OrganizationsPlace | CommunityPlace;

export const isAccountPlace = (place: Place): place is AccountPlace =>
  place.page === "linkedDevices" || place.page === "approvals" || place.page === "keychain" || place.page === "preferences" || place.page === "profile";
export const isCommunityPlace = (place: Place): place is CommunityPlace => place.page === "communityWorkflows" || place.page === "communityFeedback";

const APPROVALS_PATH = "/approvals";
const KEYCHAIN_PATH = "/keychain";
const PREFERENCES_PATH = "/preferences";
const PROFILE_PATH = "/profile";
const ORGANIZATIONS_PATH = "/organizations";
const NEW_ORGANIZATION_PATH = "/organizations/new";
const COMMUNITY_PATH = "/community";
const FEEDBACK_PATH = "/community/feedback";

function queryValues({ query, key: wanted }: { readonly query: string; readonly key: string }): string[] {
  return query.split("&").flatMap((pair) => {
    const [key = "", value = ""] = pair.split("=");
    try {
      return decodeURIComponent(key) === wanted ? [decodeURIComponent(value.replaceAll("+", " "))] : [];
    } catch {
      return [];
    }
  });
}

/** The first value a query gives a key. An empty one counts as none. */
const getQueryValue = (input: Parameters<typeof queryValues>[0]): Option.Option<string> =>
  pipe(
    Arr.head(queryValues(input)),
    Option.filter((value) => value !== ""),
  );

/** The place an address names; any other path (`/`, `/login`) is Sessions. Parsed by hand, as `signInRequestLink/parse.ts` explains. */
export function placeOfUrl(href: string): Place {
  const [, path = "/", query = ""] = Option.getOrElse(Option.fromNullOr(/^[a-z][a-z0-9+.-]*:\/\/[^/?#]*(\/[^?#]*)?(?:\?([^#]*))?/i.exec(href)), () => []);
  if (path === APPROVALS_PATH) {
    const maybeRequest = Option.all({ organization: getQueryValue({ query, key: "organization" }), challengeId: getQueryValue({ query, key: "request" }) });
    return { page: "approvals", maybeRequest };
  }
  if (path === KEYCHAIN_PATH) return { page: "keychain" };
  if (path === PREFERENCES_PATH) return { page: "preferences" };
  if (path === PROFILE_PATH) return { page: "profile" };
  if (path === COMMUNITY_PATH) return { page: "communityWorkflows" };
  if (path === FEEDBACK_PATH || path.startsWith(FEEDBACK_PATH + "/")) {
    return { page: "communityFeedback", section: feedbackCategoryOf(path.slice(FEEDBACK_PATH.length + 1)) };
  }
  if (path === NEW_ORGANIZATION_PATH) return { page: "newOrganization" };
  if (path !== ORGANIZATIONS_PATH) return { page: "linkedDevices" };
  const maybeName = getQueryValue({ query, key: "name" });
  if (Option.isNone(maybeName)) return { page: "organizations" };
  const maybeAsked = Option.map(getQueryValue({ query, key: "tab" }), (value) => (value === "users" ? "teams" : value));
  const tab = Option.getOrElse(
    Arr.findFirst(ORGANIZATION_TABS, (one) => Option.contains(maybeAsked, one)),
    () => FIRST_ORGANIZATION_TAB,
  );
  const maybeConnector = Option.filter(getQueryValue({ query, key: "connector" }), () => tab === "connectors");
  const maybeElement = getQueryValue({ query, key: "element" });
  const maybeWorkflow = pipe(
    getQueryValue({ query, key: "workflow" }),
    Option.filter(() => tab === "workflows"),
    Option.map((workflow): WorkflowFocus => ({
      workflow,
      version: Option.getOrElse(getQueryValue({ query, key: "version" }), () => CURRENT_VERSION),
      subSteps: queryValues({ query, key: "subworkflow" }),
      maybeElement,
      maybeComment: Option.flatMap(maybeElement, () => getQueryValue({ query, key: "comment" })),
    })),
  );
  return { page: "organization", name: maybeName.value, tab, maybeConnector, maybeWorkflow };
}

function workflowQuery({ workflow, version, subSteps, maybeElement, maybeComment }: WorkflowFocus): string {
  const pair = (key: string) => (value: string) => `&${key}=${encodeURIComponent(value)}`;
  return [
    pair("workflow")(workflow),
    ...(version === CURRENT_VERSION ? [] : [pair("version")(version)]),
    ...subSteps.map(pair("subworkflow")),
    ...Option.toArray(Option.map(maybeElement, pair("element"))),
    ...Option.toArray(
      pipe(
        maybeElement,
        Option.flatMap(() => maybeComment),
        Option.map(pair("comment")),
      ),
    ),
  ].join("");
}

export function pathOfPlace(place: Place): string {
  switch (place.page) {
    case "linkedDevices":
      return "/";
    case "approvals":
      return Option.match(place.maybeRequest, {
        onNone: () => APPROVALS_PATH,
        onSome: ({ organization, challengeId }) =>
          `${APPROVALS_PATH}?organization=${encodeURIComponent(organization)}&request=${encodeURIComponent(challengeId)}`,
      });
    case "keychain":
      return KEYCHAIN_PATH;
    case "preferences":
      return PREFERENCES_PATH;
    case "profile":
      return PROFILE_PATH;
    case "communityWorkflows":
      return COMMUNITY_PATH;
    case "communityFeedback":
      return place.section === defaultFeedbackCategory ? FEEDBACK_PATH : FEEDBACK_PATH + "/" + place.section;
    case "organizations":
      return ORGANIZATIONS_PATH;
    case "organization":
      return `${ORGANIZATIONS_PATH}?name=${encodeURIComponent(place.name)}${place.tab === FIRST_ORGANIZATION_TAB ? "" : `&tab=${place.tab}`}${place.tab === "connectors" ? Option.match(place.maybeConnector, { onNone: () => "", onSome: (connector) => `&connector=${encodeURIComponent(connector)}` }) : ""}${Option.match(place.maybeWorkflow, { onNone: () => "", onSome: workflowQuery })}`;
    case "newOrganization":
      return NEW_ORGANIZATION_PATH;
  }
}
