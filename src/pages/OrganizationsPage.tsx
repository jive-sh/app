import { api } from "@jive-sh/server-client";
import { Option } from "effect";
import { useEffect, useState, type ReactNode } from "react";
import { hasData, useLiveQuery, useLiveSession } from "../liveQueries";
import { FIRST_ORGANIZATION_TAB, ORGANIZATION_TABS, type OrganizationsPlace, type OrganizationTab, type Place, type WorkflowFocus } from "../place";
import type { Organization } from "../session";
import { failureOf } from "../problem";
import { ErrorText } from "../theme/components";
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
import { WorkflowErrorBoundary } from "./WorkflowErrorBoundary";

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
  const token = useLiveSession();
  const query = useLiveQuery(api.organizations.list, token === undefined ? "skip" : { sessionToken: token });
  const [selecting, select] = useState(false);
  const [created, setCreated] = useState<string>();
  const list = hasData(query) ? query.data : undefined;

  useEffect(() => {
    if (created !== undefined && list?.some(({ name }) => name === created)) {
      setCreated(undefined);
      go({ page: "organization", name: created, tab: FIRST_ORGANIZATION_TAB });
    }
  }, [created, go, list]);

  const state: State = hasData(query) ? { status: "shown", organizations: query.data }
    : query._tag === "Failed" ? { status: "failed", message: failureOf(query.error) } : { status: "loading" };
  return {
    state, selecting, select,
    onCreated: async (name) => { setCreated(name); },
    onLeft: async () => { go({ page: "organizations" }); },
  };
}

/** What the Organizations tab shows: with nothing chosen, the first organization, or the new-organization form when there is none. */
function chosenOf(place: OrganizationsPlace, state: State): OrganizationsPlace {
  if (place.page !== "organizations" || state.status !== "shown") return place;
  const first = state.organizations[0];
  return first === undefined ? { page: "newOrganization" } : { page: "organization", name: first.name, tab: FIRST_ORGANIZATION_TAB };
}

/**
 * The second level under Organizations: one tab naming the chosen organization, with ▾. Pressing it drops the list of
 * organizations from the strip, the chosen one marked ✓ and "+ New" last. The third level, under it, is the chosen
 * organization's tabs; it isn't drawn while the list is, nor for a new organization or one that isn't there.
 */
function OrganizationsStrip({ place: opened, go, openOrganization, organizations }: {
  readonly place: OrganizationsPlace;
  readonly go: (place: Place) => void;
  readonly openOrganization: (name: string, tab: OrganizationTab) => void;
  readonly organizations: Organizations;
}) {
  const place = chosenOf(opened, organizations.state);
  const open = organizations.selecting;
  if (place.page === "organizations") return null;
  if (organizations.state.status !== "shown") return null;
  const listed = place.page === "organization" && organizations.state.organizations.some(({ name }) => name === place.name);
  if (place.page === "organization" && !listed && organizations.state.organizations.length === 0) return null;
  const label = place.page === "newOrganization" ? "+ New" : listed ? place.name : "Choose organization";
  const options: DropdownOption[] = organizations.state.organizations.map(({ name }) => ({
    key: "organization:" + name,
    label: name,
    maybeDetail: Option.none(),
    accent: false,
    selected: place.page === "organization" && place.name === name,
    onPress: () => {
      organizations.select(false);
      openOrganization(name, place.page === "organization" ? place.tab : FIRST_ORGANIZATION_TAB);
    },
  }));
  options.push({ key: "new", label: "+ New", maybeDetail: Option.none(), accent: false, selected: false, onPress: () => { organizations.select(false); go({ page: "newOrganization" }); } });
  return (
    <YStack>
      <Dropdown label="Organization" listLabel="Organizations" shown={label} maybeShownDetail={Option.none()} open={open} onToggle={() => organizations.select(!open)} options={options} />
      {place.page === "organization" && !open && listed ? (
        <TabStrip
          label={`Organization ${place.name}`}
          first={false}
          compact={false}
          tabs={ORGANIZATION_TABS.map((tab) => plainTab({ key: tab, label: ORGANIZATION_TAB_PAGES[tab].label, selected: place.tab === tab,
            onPress: () => { if (place.tab !== tab) openOrganization(place.name, tab); } }))}
        />
      ) : null}
    </YStack>
  );
}

/** What is chosen in the selector: one organization, or the form that creates one. */
export function OrganizationsPage({ place: opened, go, openOrganization, organizations, sections, connectorSelections, onConnectorSelectionChange }: {
  readonly place: OrganizationsPlace;
  readonly go: (place: Place) => void;
  readonly openOrganization: (name: string, tab: OrganizationTab) => void;
  readonly organizations: Organizations;
  readonly sections: ReactNode;
  readonly connectorSelections: ReadonlyMap<string, ConnectorSelection>;
  readonly onConnectorSelectionChange: (name: string, selection: ConnectorSelection) => void;
}) {
  const { state, onCreated, onLeft, selecting } = organizations;
  const place = chosenOf(opened, state);
  const header = <YStack>{sections}<OrganizationsStrip place={opened} go={go} openOrganization={openOrganization} organizations={organizations} /></YStack>;
  if (place.page === "organization" && place.tab === "workflows" && state.status === "shown") {
    const organization = state.organizations.find(({ name }) => name === place.name);
    if (organization !== undefined) return (
      <WorkflowErrorBoundary key={place.name}
        layoutFallback={(retry) => <PageUnder maybeHeader={Option.some(header)} keepDiagramInPlace={false}><PageColumn wide>{retry}</PageColumn></PageUnder>}>
        <OrganizationWorkflows organization={organization} workflowFocus={place.workflow}
          onWorkflowFocusChange={(workflow) => go({ ...place, workflow })}
          layout={(selector, content, showingDiagram) => <PageUnder keepDiagramInPlace={showingDiagram && !selecting}
            key={place.workflow === undefined ? "all" : "workflow:" + place.workflow.workflow}
            maybeHeader={Option.some(<YStack>{header}{selecting ? null : selector}</YStack>)}>
            <PageColumn dimmed={selecting} wide>
              <YStack role="group" aria-label={`Organization ${place.name}`}><RequiredResourcesAsk organization={organization} />{content}</YStack>
            </PageColumn>
          </PageUnder>} />
      </WorkflowErrorBoundary>
    );
  }
  return <PageUnder maybeHeader={Option.some(header)} keepDiagramInPlace={false}>
    <PageColumn dimmed={selecting} wide={place.page === "organization" && place.tab === "workflows"}>
      {state.status === "loading" ? <Row items="center" borderBottomWidth={0}><Spinner color="color" /></Row> : null}
      {state.status === "failed" ? <Row><ErrorText mt="0">{state.message}</ErrorText></Row> : null}
      {state.status === "shown" && place.page === "organization" ? <OrganizationDetails place={place}
        organizations={state.organizations} onLeft={onLeft} connectorSelection={connectorSelections.get(place.name)}
        onConnectorSelectionChange={(selection) => onConnectorSelectionChange(place.name, selection)}
        onWorkflowFocusChange={(workflow) => go({ page: "organization", name: place.name, tab: place.tab, ...(workflow === undefined ? {} : { workflow }) })} /> : null}
      {place.page === "newOrganization" ? <NewOrganizationForm onCreated={onCreated} /> : null}
    </PageColumn>
  </PageUnder>;
}

function OrganizationDetails({ place, organizations, onLeft, connectorSelection, onConnectorSelectionChange, onWorkflowFocusChange }: {
  readonly place: Extract<OrganizationsPlace, { page: "organization" }>;
  readonly organizations: ReadonlyArray<Organization>;
  readonly onLeft: () => Promise<void>;
  readonly connectorSelection?: ConnectorSelection;
  readonly onConnectorSelectionChange: (selection: ConnectorSelection) => void;
  readonly onWorkflowFocusChange: (focus: WorkflowFocus | undefined) => void;
}) {
  const { name, tab } = place;
  const organization = organizations.find((listed) => listed.name === name);
  if (organization === undefined) return <Row><Dim>Not found</Dim></Row>;
  const { Page } = ORGANIZATION_TAB_PAGES[tab];
  return (
    <YStack role="group" aria-label={`Organization ${name}`}>
      <RequiredResourcesAsk organization={organization} />
      <Page key={`${tab} ${name}`} organization={organization} onLeft={onLeft}
        connectorSelection={connectorSelection} onConnectorSelectionChange={onConnectorSelectionChange}
        workflowFocus={place.workflow} onWorkflowFocusChange={onWorkflowFocusChange} />
    </YStack>
  );
}
