import { Option } from "effect";
import { useEffect, useRef, useState } from "react";
import { useWaitingCount } from "../actionRequestsData";
import {
  APPROVALS,
  currentWorkflow,
  isAccountPlace,
  isCommunityPlace,
  usePlace,
  type AccountPlace,
  type CommunityPlace,
  type CurrentPlace,
  type OrganizationsPlace,
  type OrganizationTab,
  type Place,
} from "../place";
import { type Account } from "../session";
import { plainTab, TabStrip } from "../theme/TabStrip";
import { ApprovalsPage } from "./ApprovalsPage";
import { ApproveActionRequestPage } from "./ApproveActionRequestPage";
import { KeychainPage } from "./KeychainPage";
import { Spinner, YStack } from "../theme/tamagui";
import { SessionsPage } from "./SessionsPage";
import { OrganizationsPage, useOrganizations } from "./OrganizationsPage";
import { PreferencesPage } from "./PreferencesPage";
import { ProfilePage } from "./ProfilePage";
import { CommunityHome } from "./CommunityHome";
import type { ConnectorSelection } from "./OrganizationConnectors";
import { Page, PageUnder } from "./Screen";
import type { Content } from "../theme/content";

interface HomeProps {
  readonly account: Account;
  readonly onLogOut: () => void;
}

export const HomePage = (props: HomeProps) =>
  Option.match(usePlace(props.account), {
    onNone: () => (
      <Page>
        <Spinner color="color" />
      </Page>
    ),
    onSome: (current) => <HomeTabs {...props} {...current} />,
  });

function HomeTabs({ account, onLogOut, place, go, restored }: HomeProps & CurrentPlace) {
  const accountPlace = isAccountPlace(place);
  const communityPlace = isCommunityPlace(place);
  const lastPlace = useRef<{ account: AccountPlace; organizations: OrganizationsPlace; community: CommunityPlace }>({
    account: { page: "linkedDevices" },
    organizations: { page: "organizations" },
    community: { page: "communityWorkflows" },
  });
  const [connectorSelections, setConnectorSelections] = useState<ReadonlyMap<string, ConnectorSelection>>(() => new Map());
  const connectorSlugs = useRef(new Map<string, string>());
  const workflowSelections = useRef(new Map<string, string>());
  const waiting = useWaitingCount({ isAccountOpen: accountPlace, isListOpen: place.page === "approvals" });
  /** How many requests wait for this account, none while there are none. */
  const maybeWaitingCount = waiting.count === 0 ? Option.none() : Option.some(String(waiting.count));

  useEffect(() => {
    if (isAccountPlace(place)) lastPlace.current.account = place;
    else if (isCommunityPlace(place)) lastPlace.current.community = place;
    else lastPlace.current.organizations = place;
    if (place.page === "organization" && place.tab === "connectors") {
      if (Option.isNone(place.maybeConnector)) connectorSlugs.current.delete(place.name);
      else connectorSlugs.current.set(place.name, place.maybeConnector.value);
    }
    if (place.page === "organization" && place.tab === "workflows") {
      if (Option.isNone(place.maybeWorkflow)) workflowSelections.current.delete(place.name);
      else workflowSelections.current.set(place.name, place.maybeWorkflow.value.workflow);
    }
  }, [place]);

  const openOrganization = (name: string, tab: OrganizationTab) => {
    const maybeConnector = tab === "connectors" ? Option.fromUndefinedOr(connectorSlugs.current.get(name)) : Option.none();
    const maybeWorkflow = tab === "workflows" ? Option.fromUndefinedOr(workflowSelections.current.get(name)) : Option.none();
    go({ page: "organization", name, tab, maybeConnector, maybeWorkflow: Option.map(maybeWorkflow, currentWorkflow) });
  };
  const rememberConnector = (name: string, selection: ConnectorSelection) => setConnectorSelections((previous) => new Map(previous).set(name, selection));
  if (place.page === "approvals" && Option.isSome(place.maybeRequest)) {
    const address = place.maybeRequest.value;
    return <ApproveActionRequestPage key={address.organization + " " + address.challengeId} address={address} onBack={() => go(APPROVALS)} />;
  }
  const sections = (
    <TabStrip
      label="Sections"
      first
      compact={false}
      tabs={[
        {
          ...plainTab({
            key: "account",
            label: "Account",
            selected: accountPlace,
            onPress: () => {
              if (!accountPlace) go(lastPlace.current.account);
            },
          }),
          maybeDetail: maybeWaitingCount,
        },
        plainTab({
          key: "organizations",
          label: "Organizations",
          selected: !accountPlace && !communityPlace,
          onPress: () => {
            if (accountPlace || communityPlace) go(lastPlace.current.organizations);
          },
        }),
        plainTab({
          key: "community",
          label: "Community",
          selected: communityPlace,
          onPress: () => {
            if (!communityPlace) go(lastPlace.current.community);
          },
        }),
      ]}
    />
  );
  if (communityPlace) return <CommunityHome place={place} go={go} sections={sections} />;
  if (!accountPlace)
    return (
      <OrganizationsHome
        place={place}
        restored={restored}
        go={go}
        openOrganization={openOrganization}
        sections={sections}
        connectorSelections={connectorSelections}
        onConnectorSelectionChange={rememberConnector}
      />
    );
  const header = (
    <YStack>
      {sections}
      <TabStrip
        label="Account"
        first={false}
        compact
        tabs={[
          plainTab({ key: "linkedDevices", label: "Sessions", selected: place.page === "linkedDevices", onPress: () => go({ page: "linkedDevices" }) }),
          {
            ...plainTab({ key: "approvals", label: "Approvals", selected: place.page === "approvals", onPress: () => go(APPROVALS) }),
            maybeDetail: maybeWaitingCount,
          },
          plainTab({ key: "keychain", label: "Keychain", selected: place.page === "keychain", onPress: () => go({ page: "keychain" }) }),
          plainTab({ key: "preferences", label: "Preferences", selected: place.page === "preferences", onPress: () => go({ page: "preferences" }) }),
          plainTab({ key: "profile", label: "Profile", selected: place.page === "profile", onPress: () => go({ page: "profile" }) }),
        ]}
      />
    </YStack>
  );

  return (
    <PageUnder maybeHeader={Option.some(header)} keepDiagramInPlace={false}>
      {place.page === "linkedDevices" ? (
        <SessionsPage onLogOut={onLogOut} />
      ) : place.page === "approvals" ? (
        <ApprovalsPage onHeard={waiting.learn} onOpen={(address) => go({ page: "approvals", maybeRequest: Option.some(address) })} />
      ) : place.page === "keychain" ? (
        <KeychainPage />
      ) : place.page === "profile" ? (
        <ProfilePage account={account} />
      ) : (
        <PreferencesPage />
      )}
    </PageUnder>
  );
}

/** Leaving Organizations discards its snapshot. Reopening the section reads the current memberships. */
function OrganizationsHome({
  place,
  restored,
  go,
  openOrganization,
  sections,
  connectorSelections,
  onConnectorSelectionChange,
}: {
  readonly place: OrganizationsPlace;
  readonly restored: boolean;
  readonly go: (place: Place) => void;
  readonly openOrganization: (name: string, tab: OrganizationTab) => void;
  readonly sections: Content;
  readonly connectorSelections: ReadonlyMap<string, ConnectorSelection>;
  readonly onConnectorSelectionChange: (name: string, selection: ConnectorSelection) => void;
}) {
  const organizations = useOrganizations({ go });
  const { state } = organizations;
  useEffect(() => {
    if (restored && place.page === "organization" && state.status === "shown" && !state.organizations.some(({ name }) => name === place.name))
      go({ page: "organizations" });
  }, [restored, place, state, go]);
  return (
    <OrganizationsPage
      place={place}
      go={go}
      openOrganization={openOrganization}
      organizations={organizations}
      sections={sections}
      connectorSelections={connectorSelections}
      onConnectorSelectionChange={onConnectorSelectionChange}
    />
  );
}
