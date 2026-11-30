import { useCallback, useEffect, useState } from "react";
import { useWindowDimensions } from "react-native";
import type { OrganizationsPlace, Place } from "../place";
import { loadOrganizations, loadUsage, messageOf, type Organization, type OrganizationUsage } from "../session";
import { ErrorText, Text, Value } from "../theme/components";
import { Dim, Fact, PageColumn, Row } from "../theme/rows";
import { TabStrip } from "../theme/TabStrip";
import { ScrollView, Spinner, XStack, YStack } from "../theme/tamagui";
import { usageFigureInWords } from "../usageFigure/format";
import { NewOrganizationForm } from "./NewOrganizationForm";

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
}

/** Reads the organizations once `enabled`: the Organizations tab is open and someone is signed in. */
export function useOrganizations({ enabled, go }: { readonly enabled: boolean; readonly go: (place: Place) => void }): Organizations {
  const [state, setState] = useState<State>({ status: "loading" });
  const [selecting, select] = useState(false);

  const reload = useCallback(async () => {
    try {
      setState({ status: "shown", organizations: await loadOrganizations() });
    } catch (cause) {
      setState({ status: "failed", message: `Jive could not read the organizations: ${messageOf(cause)}` });
    }
  }, []);

  useEffect(() => {
    if (enabled) void reload();
  }, [enabled, reload]);

  const onCreated = useCallback(async (name: string) => {
    await reload();
    go({ page: "organization", name });
  }, [reload, go]);

  return { state, selecting, select, onCreated };
}

/** What the Organizations tab shows: with nothing chosen, the first organization, or the new-organization form when there is none. */
function chosenOf(place: OrganizationsPlace, state: State): OrganizationsPlace {
  if (place.page !== "organizations" || state.status !== "shown") return place;
  const first = state.organizations[0];
  return first === undefined ? { page: "newOrganization" } : { page: "organization", name: first.name };
}

/**
 * The second level under Organizations: one tab naming the chosen organization, with ▾. Pressing it drops the list of
 * organizations from the strip, the chosen one marked ✓ and "+ New" last.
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
  const label = place.page === "organization" ? place.name : "+ New";
  return (
    <YStack>
      <TabStrip label="Organization" tabs={[{ key: "organization", label, selected: true, expanded: open, onPress: () => organizations.select(!organizations.selecting) }]} />
      {open && organizations.state.status === "shown" ? (
        <ScrollView role="list" aria-label="Organizations" bg="strip-background" maxH={Math.max(138, windowHeight / 2)}>
          {organizations.state.organizations.map(({ name }) => {
            const chosen = place.page === "organization" && place.name === name;
            return <SelectorEntry key={name} name={name} chosen={chosen} onPress={() => choose({ page: "organization", name })} />;
          })}
          <SelectorEntry name="+ New" chosen={place.page === "newOrganization"} onPress={() => choose({ page: "newOrganization" })} />
        </ScrollView>
      ) : null}
    </YStack>
  );
}

function SelectorEntry({ name, chosen, onPress }: { readonly name: string; readonly chosen: boolean; readonly onPress: () => void }) {
  return (
    <XStack role="button" tabIndex={0} aria-label={name} onPress={onPress} cursor="pointer" items="center" minH={46} px="4" borderBottomWidth={1} borderColor="line-color">
      <Text fontSize={16} fontWeight={chosen ? "700" : "400"}>{chosen ? `✓ ${name}` : name}</Text>
    </XStack>
  );
}

/** What is chosen in the selector: one organization, or the form that creates one. */
export function OrganizationsPage({ place: opened, organizations }: { readonly place: OrganizationsPlace; readonly organizations: Organizations }) {
  const { state, onCreated, selecting } = organizations;
  const place = chosenOf(opened, state);
  return (
    <PageColumn dimmed={selecting}>
      {state.status === "loading" ? <Row items="center" borderBottomWidth={0}><Spinner color="color" /></Row> : null}
      {state.status === "failed" ? <Row><ErrorText mt="0">{state.message}</ErrorText></Row> : null}
      {state.status === "shown" && place.page === "organization" ? <OrganizationDetails name={place.name} organizations={state.organizations} /> : null}
      {place.page === "newOrganization" ? <NewOrganizationForm onCreated={onCreated} /> : null}
    </PageColumn>
  );
}

/**
 * One organization: its Convex server, Managed or Self-hosted in words with its address, for a managed server what it
 * used this month (`ThisMonth`), and its code repositories.
 */
function OrganizationDetails({ name, organizations }: { readonly name: string; readonly organizations: ReadonlyArray<Organization> }) {
  const organization = organizations.find((listed) => listed.name === name);
  if (organization === undefined) return <Row><Dim>No organization named {name} is registered on Jive.</Dim></Row>;
  const server = organization.convexServer;
  return (
    <YStack role="group" aria-label={`Organization ${organization.name}`}>
      {server !== undefined ? (
        <>
          <Fact name="Hosting"><Value fontSize={15}>{server.hosting === "managed" ? "Managed" : "Self-hosted"}</Value></Fact>
          <Fact name="Convex server"><Value fontSize={15}>{server.url}</Value></Fact>
        </>
      ) : null}
      {server !== undefined && server.hosting === "managed" ? <ThisMonth name={organization.name} /> : null}
      <Fact name="Repositories">
        {organization.codeRepositories.length === 0
          ? <Value fontSize={15}>None</Value>
          : organization.codeRepositories.map(({ owner, name: repository }) => <Value key={`${owner}/${repository}`} fontSize={15}>{owner}/{repository}</Value>)}
      </Fact>
    </YStack>
  );
}

type UsageState =
  | { readonly status: "loading" }
  | { readonly status: "shown"; readonly usage: OrganizationUsage | undefined }
  | { readonly status: "failed"; readonly message: string };

/**
 * "This month": what a managed organization's Convex deployment used this calendar month (UTC), each metric Convex
 * reports with its figure, as the server reads it from the deployment (`organizations:usage`). Convex bills Jive's team
 * as one bill, so this is what this organization costs. Says so when Convex hasn't loaded all earlier usage yet, or why
 * the deployment didn't answer.
 */
function ThisMonth({ name }: { readonly name: string }) {
  const [state, setState] = useState<UsageState>({ status: "loading" });
  useEffect(() => {
    let current = true;
    void loadUsage().then(
      (usage) => { if (current) setState({ status: "shown", usage: usage.find((organization) => organization.name === name)?.usage }); },
      (cause) => { if (current) setState({ status: "failed", message: `Jive could not read this month's usage: ${messageOf(cause)}` }); },
    );
    return () => { current = false; };
  }, [name]);
  return (
    <Fact name="This month">
      {state.status === "loading" ? <Spinner color="color" self="flex-start" /> : null}
      {state.status === "failed" ? <ErrorText mt="0" text="left">{state.message}</ErrorText> : null}
      {state.status === "shown" && state.usage === undefined ? <Value fontSize={15}>Not reported</Value> : null}
      {state.status === "shown" && state.usage !== undefined && state.usage.status === "unavailable" ? <ErrorText mt="0" text="left">{state.usage.reason}</ErrorText> : null}
      {state.status === "shown" && state.usage !== undefined && state.usage.status === "measured" ? (
        <>
          {state.usage.metrics.length === 0 ? <Value fontSize={15}>No usage yet</Value> : null}
          {state.usage.metrics.map((metric) => <Value key={metric.metric} fontSize={15}>{metric.metric}: {usageFigureInWords(metric)}</Value>)}
          {state.usage.seedStatus !== "complete" ? <Dim>Convex is still loading earlier usage, so these may be low.</Dim> : null}
        </>
      ) : null}
    </Fact>
  );
}
