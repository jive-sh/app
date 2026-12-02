import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { useWindowDimensions } from "react-native";
import { FIRST_ORGANIZATION_TAB, ORGANIZATION_TABS, type OrganizationsPlace, type Place } from "../place";
import { loadOrganizations, type Organization } from "../session";
import { failureOf } from "../problem";
import { ErrorText, Text } from "../theme/components";
import { Dim, PageColumn, Row } from "../theme/rows";
import { TabStrip } from "../theme/TabStrip";
import { ScrollView, Spinner, XStack, YStack } from "../theme/tamagui";
import { NewOrganizationForm } from "./NewOrganizationForm";
import { ORGANIZATION_TAB_PAGES } from "./organizationTabs";
import { WEIGHT_STRONG, WEIGHT_TEXT } from "../theme/shape";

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
  /** Reads them again, then opens the one just created. */
  readonly onCreated: (name: string) => Promise<void>;
  /** Reads them again, then opens the first: the account has left the open one. */
  readonly onLeft: () => Promise<void>;
}

/** Each opening has its own snapshot. Closing the section invalidates pending reads and navigation. */
export function useOrganizations({ go }: { readonly go: (place: Place) => void }): Organizations {
  const [state, setState] = useState<State>({ status: "loading" });
  const [selecting, select] = useState(false);
  const active = useRef(false);
  const request = useRef(0);

  const reload = useCallback(async (created?: string) => {
    if (!active.current) return;
    const current = ++request.current;
    try {
      const organizations = await loadOrganizations();
      if (current !== request.current) return;
      setState({ status: "shown", organizations });
    } catch (cause) {
      if (current !== request.current) return;
      setState({ status: "failed", message: failureOf(cause) });
    }
    if (created !== undefined) go({ page: "organization", name: created, tab: FIRST_ORGANIZATION_TAB });
  }, [go]);

  useLayoutEffect(() => {
    active.current = true;
    void reload();
    return () => {
      active.current = false;
      request.current += 1;
    };
  }, [reload]);

  const onLeft = useCallback(async () => {
    await reload();
    if (active.current) go({ page: "organizations" });
  }, [reload, go]);

  return { state, selecting, select, onCreated: reload, onLeft };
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
export function OrganizationsStrip({ place: opened, go, organizations }: { readonly place: OrganizationsPlace; readonly go: (place: Place) => void; readonly organizations: Organizations }) {
  const { height: windowHeight } = useWindowDimensions();
  const place = chosenOf(opened, organizations.state);
  const open = organizations.selecting;
  const choose = (next: Place) => {
    organizations.select(false);
    go(next);
  };
  if (place.page === "organizations") return null;
  if (organizations.state.status !== "shown") return null;
  const listed = place.page === "organization" && organizations.state.organizations.some(({ name }) => name === place.name);
  if (place.page === "organization" && !listed && organizations.state.organizations.length === 0) return null;
  const label = place.page === "newOrganization" ? "+ New" : listed ? place.name : "Choose organization";
  return (
    <YStack>
      <TabStrip label="Organization" tabs={[{ key: "organization", label, selected: true, expanded: open, onPress: () => organizations.select(!organizations.selecting) }]} />
      {open && organizations.state.status === "shown" ? (
        <ScrollView role="list" aria-label="Organizations" bg="strip-background" maxH={Math.max(138, windowHeight / 2)}>
          {organizations.state.organizations.map(({ name }) => {
            const chosen = place.page === "organization" && place.name === name;
            return <SelectorEntry key={name} name={name} chosen={chosen} onPress={() => choose({ page: "organization", name, tab: place.page === "organization" ? place.tab : FIRST_ORGANIZATION_TAB })} />;
          })}
          <SelectorEntry name="+ New" chosen={place.page === "newOrganization"} onPress={() => choose({ page: "newOrganization" })} />
        </ScrollView>
      ) : null}
      {place.page === "organization" && !open && listed ? (
        <TabStrip
          label={`Organization ${place.name}`}
          tabs={ORGANIZATION_TABS.map((tab) => ({ key: tab, label: ORGANIZATION_TAB_PAGES[tab].label, selected: place.tab === tab, onPress: () => go({ ...place, tab }) }))}
        />
      ) : null}
    </YStack>
  );
}

function SelectorEntry({ name, chosen, onPress }: { readonly name: string; readonly chosen: boolean; readonly onPress: () => void }) {
  return (
    <XStack role="button" tabIndex={0} aria-label={name} onPress={onPress} cursor="pointer" items="center" minH={46} px="4" borderBottomWidth={1} borderColor="line-color">
      <Text fontSize={16} fontWeight={chosen ? WEIGHT_STRONG : WEIGHT_TEXT}>{chosen ? `✓ ${name}` : name}</Text>
    </XStack>
  );
}

/** What is chosen in the selector: one organization, or the form that creates one. */
export function OrganizationsPage({ place: opened, organizations }: { readonly place: OrganizationsPlace; readonly organizations: Organizations }) {
  const { state, onCreated, onLeft, selecting } = organizations;
  const place = chosenOf(opened, state);
  return (
    <PageColumn dimmed={selecting}>
      {state.status === "loading" ? <Row items="center" borderBottomWidth={0}><Spinner color="color" /></Row> : null}
      {state.status === "failed" ? <Row><ErrorText mt="0">{state.message}</ErrorText></Row> : null}
      {state.status === "shown" && place.page === "organization" ? <OrganizationDetails place={place} organizations={state.organizations} onLeft={onLeft} /> : null}
      {place.page === "newOrganization" ? <NewOrganizationForm onCreated={onCreated} /> : null}
    </PageColumn>
  );
}

function OrganizationDetails({ place, organizations, onLeft }: { readonly place: Extract<OrganizationsPlace, { page: "organization" }>; readonly organizations: ReadonlyArray<Organization>; readonly onLeft: () => Promise<void> }) {
  const { name, tab } = place;
  const organization = organizations.find((listed) => listed.name === name);
  if (organization === undefined) return <Row><Dim>Not found</Dim></Row>;
  const { Page } = ORGANIZATION_TAB_PAGES[tab];
  return (
    <YStack role="group" aria-label={`Organization ${name}`}>
      <Page key={`${tab} ${name}`} organization={organization} onLeft={onLeft} />
    </YStack>
  );
}
