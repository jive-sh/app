import { api } from "@jive-sh/server-client";
import { Array as Arr, Option, pipe } from "effect";
import { useEffect, useState } from "react";
import { hasData, useLiveQuery, useSessionToken, whenSignedIn } from "../liveQueries";
import { FIRST_ORGANIZATION_TAB, ORGANIZATION_TABS, type OrganizationsPlace, type OrganizationTab, type Place, type WorkflowFocus } from "../place";
import type { Organization } from "../session";
import { formatFailure, userError } from "../problem";
import { ErrorText } from "../theme/components";
import type { Content } from "../theme/content";

import { Dropdown, type DropdownOption } from "../theme/Dropdown";
import { Dim, PageColumn, Row } from "../theme/rows";
import { plainTab, TabStrip } from "../theme/TabStrip";
import { Spinner, YStack } from "../theme/tamagui";
import { NewOrganizationForm } from "./NewOrganizationForm";
import type { ConnectorSelection } from "./OrganizationConnectors";
import { ORGANIZATION_TAB_PAGES } from "./organizationTabs";
import { OrganizationWorkflows } from "./OrganizationWorkflows";
import { RequiredResourcesAsk } from "./RequiredResourcesStep";
import { PageUnder } from "./Screen";
import { WorkflowErrorBoundary, WORKFLOWS_PROBLEM } from "./WorkflowErrorBoundary";

type State =
  | { readonly status: "loading" }
  | { readonly status: "shown"; readonly organizations: ReadonlyArray<Organization> }
  | { readonly status: "failed"; readonly message: string };

/** The organizations registered on Jive (`organizations:list`), shared by the selector and the page under it. */
export interface Organizations {
  readonly state: State;
  /** Whether the selector's list is dropped; the page under it is dimmed while it is. */
  readonly selecting: boolean;
  readonly select: (selecting: boolean) => void;
  /** Opens the new organization after the membership subscription includes it. */
  readonly onCreated: (name: string) => Promise<void>;
  /** Opens the organization list after the account leaves the open one. */
  readonly onLeft: () => Promise<void>;
}

export function useOrganizations({ go }: { readonly go: (place: Place) => void }): Organizations {
  const query = useLiveQuery(
    api.organizations.list,
    whenSignedIn(useSessionToken(), (sessionToken) => ({ sessionToken })),
  );
  const [selecting, select] = useState(false);
  const [maybeCreated, setCreated] = useState(Option.none<string>());
  const isListed = hasData(query) && query.data.some(({ name }) => Option.contains(maybeCreated, name));

  useEffect(() => {
    if (Option.isNone(maybeCreated) || !isListed) return;
    setCreated(Option.none());
    go({ page: "organization", name: maybeCreated.value, tab: FIRST_ORGANIZATION_TAB, maybeWorkflow: Option.none() });
  }, [maybeCreated, go, isListed]);

  const state: State = hasData(query)
    ? { status: "shown", organizations: query.data }
    : query._tag === "Failed"
      ? { status: "failed", message: formatFailure(query.error, "Couldn’t load your organizations.") }
      : { status: "loading" };
  return {
    state,
    selecting,
    select,
    onCreated: async (name) => {
      setCreated(Option.some(name));
    },
    onLeft: async () => {
      go({ page: "organizations" });
    },
  };
}

/** What the Organizations tab shows: with nothing chosen, the first organization, or the new-organization form when there is none. */
const chosenOf = (place: OrganizationsPlace, state: State): OrganizationsPlace =>
  place.page !== "organizations" || state.status !== "shown"
    ? place
    : Option.match(Arr.head(state.organizations), {
        onNone: () => ({ page: "newOrganization" }),
        onSome: ({ name }) => ({ page: "organization", name, tab: FIRST_ORGANIZATION_TAB, maybeWorkflow: Option.none() }),
      });

/**
 * The second level under Organizations: one tab naming the chosen organization, with ▾. Pressing it drops the list of
 * organizations from the strip, the chosen one marked ✓ and "+ New" last. The third level, under it, is the chosen
 * organization's tabs; it isn't drawn while the list is, nor for a new organization or one that isn't there.
 */
function OrganizationsStrip({
  place: opened,
  go,
  openOrganization,
  organizations,
}: {
  readonly place: OrganizationsPlace;
  readonly go: (place: Place) => void;
  readonly openOrganization: (name: string, tab: OrganizationTab) => void;
  readonly organizations: Organizations;
}) {
  const place = chosenOf(opened, organizations.state);
  const open = organizations.selecting;
  if (place.page === "organizations" || organizations.state.status !== "shown") return <></>;
  const names = organizations.state.organizations.map(({ name }) => name);
  const listed = place.page === "organization" && names.includes(place.name);
  if (place.page === "organization" && !listed && names.length === 0) return <></>;
  const label = place.page === "newOrganization" ? "+ New" : listed ? place.name : "Choose organization";
  const optionOf = (option: Pick<DropdownOption, "key" | "label" | "selected">, choose: () => void): DropdownOption => ({
    ...option,
    maybeDetail: Option.none(),
    accent: false,
    onPress: () => {
      organizations.select(false);
      choose();
    },
  });
  const options = [
    ...names.map((name) =>
      optionOf({ key: "organization:" + name, label: name, selected: place.page === "organization" && place.name === name }, () =>
        openOrganization(name, place.page === "organization" ? place.tab : FIRST_ORGANIZATION_TAB),
      ),
    ),
    optionOf({ key: "new", label: "+ New", selected: false }, () => go({ page: "newOrganization" })),
  ];
  return (
    <YStack>
      <Dropdown
        label="Organization"
        listLabel="Organizations"
        shown={label}
        maybeShownDetail={Option.none()}
        open={open}
        onToggle={() => organizations.select(!open)}
        options={options}
      />
      {place.page === "organization" && !open && listed && (
        <TabStrip
          label={`Organization ${place.name}`}
          first={false}
          compact={false}
          tabs={ORGANIZATION_TABS.map((tab) =>
            plainTab({
              key: tab,
              label: ORGANIZATION_TAB_PAGES[tab].label,
              selected: place.tab === tab,
              onPress: () => {
                if (place.tab !== tab) openOrganization(place.name, tab);
              },
            }),
          )}
        />
      )}
    </YStack>
  );
}

/** What is chosen in the selector: one organization, or the form that creates one. */
export function OrganizationsPage({
  place: opened,
  go,
  openOrganization,
  organizations,
  sections,
  connectorSelections,
  onConnectorSelectionChange,
}: {
  readonly place: OrganizationsPlace;
  readonly go: (place: Place) => void;
  readonly openOrganization: (name: string, tab: OrganizationTab) => void;
  readonly organizations: Organizations;
  readonly sections: Content;
  readonly connectorSelections: ReadonlyMap<string, ConnectorSelection>;
  readonly onConnectorSelectionChange: (name: string, selection: ConnectorSelection) => void;
}) {
  const { state, onCreated, onLeft, selecting } = organizations;
  const place = chosenOf(opened, state);
  const header = (
    <YStack>
      {sections}
      <OrganizationsStrip place={opened} go={go} openOrganization={openOrganization} organizations={organizations} />
    </YStack>
  );
  if (place.page === "organization" && place.tab === "workflows" && state.status === "shown") {
    const maybeOrganization = Arr.findFirst(state.organizations, ({ name }) => name === place.name);
    if (Option.isSome(maybeOrganization)) {
      const organization = maybeOrganization.value;
      return (
        <WorkflowErrorBoundary
          key={place.name}
          {...WORKFLOWS_PROBLEM}
          layout={(retry) => (
            <PageUnder maybeHeader={Option.some(header)} keepDiagramInPlace={false}>
              <PageColumn wide>{retry}</PageColumn>
            </PageUnder>
          )}
        >
          <OrganizationWorkflows
            organization={organization}
            maybeFocus={place.maybeWorkflow}
            onFocusChange={(maybeWorkflow) => go({ ...place, maybeWorkflow })}
            layout={(selector, content, showingDiagram) => (
              <PageUnder
                keepDiagramInPlace={showingDiagram && !selecting}
                key={Option.match(place.maybeWorkflow, { onNone: () => "all", onSome: ({ workflow }) => "workflow:" + workflow })}
                maybeHeader={Option.some(
                  <YStack>
                    {header}
                    {selecting ? <></> : selector}
                  </YStack>,
                )}
              >
                <PageColumn dimmed={selecting} wide>
                  <YStack role="group" aria-label={`Organization ${place.name}`}>
                    <RequiredResourcesAsk organization={organization} />
                    {content}
                  </YStack>
                </PageColumn>
              </PageUnder>
            )}
          />
        </WorkflowErrorBoundary>
      );
    }
  }
  return (
    <PageUnder maybeHeader={Option.some(header)} keepDiagramInPlace={false}>
      <PageColumn dimmed={selecting} wide={place.page === "organization" && place.tab === "workflows"}>
        {state.status === "loading" && (
          <Row items="center" borderBottomWidth={0}>
            <Spinner color="color" />
          </Row>
        )}
        {state.status === "failed" && (
          <Row>
            <ErrorText mt="0">{state.message}</ErrorText>
          </Row>
        )}
        {state.status === "shown" && place.page === "organization" && (
          <OrganizationDetails
            place={place}
            organizations={state.organizations}
            onLeft={onLeft}
            maybeConnectorSelection={Option.fromUndefinedOr(connectorSelections.get(place.name))}
            onConnectorSelectionChange={(selection) => onConnectorSelectionChange(place.name, selection)}
            onWorkflowFocusChange={(maybeWorkflow) => go({ page: "organization", name: place.name, tab: place.tab, maybeWorkflow })}
          />
        )}
        {place.page === "newOrganization" && <NewOrganizationForm onCreated={onCreated} />}
      </PageColumn>
    </PageUnder>
  );
}

function OrganizationDetails({
  place,
  organizations,
  onLeft,
  maybeConnectorSelection,
  onConnectorSelectionChange,
  onWorkflowFocusChange,
}: {
  readonly place: Extract<OrganizationsPlace, { page: "organization" }>;
  readonly organizations: ReadonlyArray<Organization>;
  readonly onLeft: () => Promise<void>;
  readonly maybeConnectorSelection: Option.Option<ConnectorSelection>;
  readonly onConnectorSelectionChange: (selection: ConnectorSelection) => void;
  readonly onWorkflowFocusChange: (maybeFocus: Option.Option<WorkflowFocus>) => void;
}) {
  const { name, tab } = place;
  const { Page } = ORGANIZATION_TAB_PAGES[tab];
  return pipe(
    Arr.findFirst(organizations, (listed) => listed.name === name),
    Option.match({
      onNone: () => (
        <Row>
          <Dim>
            {userError(
              "Couldn’t open that organization.",
              "It wasn’t found in your organizations list.",
              "Choose another organization from the selector above.",
            )}
          </Dim>
        </Row>
      ),
      onSome: (organization) => {
        const isConnectorOpen = tab === "connectors" && Option.exists(maybeConnectorSelection, ({ maybeEntryId }) => Option.isSome(maybeEntryId));
        return (
          <YStack role="group" aria-label={`Organization ${name}`}>
            {!isConnectorOpen && <RequiredResourcesAsk organization={organization} />}
            <Page
              key={`${tab} ${name}`}
              organization={organization}
              onLeft={onLeft}
              maybeConnectorSelection={maybeConnectorSelection}
              onConnectorSelectionChange={onConnectorSelectionChange}
              maybeWorkflowFocus={place.maybeWorkflow}
              onWorkflowFocusChange={onWorkflowFocusChange}
            />
          </YStack>
        );
      },
    }),
  );
}
