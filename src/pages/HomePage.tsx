import { useEffect, useRef, useState } from "react";
import { CURRENT_VERSION, isAccountPlace, isCommunityPlace, usePlace, type AccountPlace, type CommunityPlace, type CurrentPlace, type OrganizationsPlace, type OrganizationTab, type Place } from "../place";
import { type Account } from "../session";
import { TabStrip } from "../theme/TabStrip";
import { KeychainPage } from "./KeychainPage";
import { Spinner, YStack } from "../theme/tamagui";
import { SessionsPage } from "./SessionsPage";
import { OrganizationsPage, useOrganizations } from "./OrganizationsPage";
import { PreferencesPage } from "./PreferencesPage";
import { ProfilePage } from "./ProfilePage";
import { CommunityHome } from "./CommunityHome";
import type { ConnectorSelection } from "./OrganizationConnectors";
import { Page } from "./Screen";


interface HomeProps {
  readonly account: Account;
  readonly onLogOut: () => void;
}

export function HomePage(props: HomeProps) {
  const current = usePlace(props.account);
  return current === undefined ? <Page><Spinner color="color" /></Page> : <HomeTabs {...props} {...current} />;
}

function HomeTabs({ account, onLogOut, place, go, restored }: HomeProps & CurrentPlace) {
  const accountPlace = isAccountPlace(place);
  const communityPlace = isCommunityPlace(place);
  const lastPlace = useRef<{ account: AccountPlace; organizations: OrganizationsPlace; community: CommunityPlace }>({
    account: { page: "linkedDevices" },
    organizations: { page: "organizations" },
    community: { page: "communityWorkflows" },
  });
  const [connectorSelections, setConnectorSelections] = useState<ReadonlyMap<string, ConnectorSelection>>(() => new Map());
  const workflowSelections = useRef(new Map<string, string>());

  useEffect(() => {
    if (isAccountPlace(place)) lastPlace.current.account = place;
    else if (isCommunityPlace(place)) lastPlace.current.community = place;
    else lastPlace.current.organizations = place;
    if (place.page === "organization" && place.tab === "workflows") {
      if (place.workflow === undefined) workflowSelections.current.delete(place.name);
      else workflowSelections.current.set(place.name, place.workflow.workflow);
    }
  }, [place]);

  const openOrganization = (name: string, tab: OrganizationTab) => {
    const workflow = tab === "workflows" ? workflowSelections.current.get(name) : undefined;
    go({ page: "organization", name, tab, ...(workflow === undefined ? {} : { workflow: { workflow, version: CURRENT_VERSION } }) });
  };
  const rememberConnector = (name: string, selection: ConnectorSelection) =>
    setConnectorSelections((previous) => new Map(previous).set(name, selection));
  const sections = (
    <TabStrip
      label="Sections"
      first
      tabs={[
        { key: "account", label: "Account", selected: accountPlace, onPress: () => { if (!accountPlace) go(lastPlace.current.account); } },
        { key: "organizations", label: "Organizations", selected: !accountPlace && !communityPlace,
          onPress: () => { if (accountPlace || communityPlace) go(lastPlace.current.organizations); } },
        { key: "community", label: "Community", selected: communityPlace, onPress: () => { if (!communityPlace) go(lastPlace.current.community); } },
      ]}
    />
  );
  if (communityPlace) return <CommunityHome place={place} go={go} sections={sections} />;
  if (!accountPlace) return <OrganizationsHome place={place} restored={restored} go={go} openOrganization={openOrganization} sections={sections}
    connectorSelections={connectorSelections} onConnectorSelectionChange={rememberConnector} />;
  const header = (
    <YStack>
      {sections}
      <TabStrip
        label="Account"
        compact
        tabs={[
          { key: "linkedDevices", label: "Sessions", selected: place.page === "linkedDevices", onPress: () => go({ page: "linkedDevices" }) },
          { key: "keychain", label: "Keychain", selected: place.page === "keychain", onPress: () => go({ page: "keychain" }) },
          { key: "preferences", label: "Preferences", selected: place.page === "preferences", onPress: () => go({ page: "preferences" }) },
          { key: "profile", label: "Profile", selected: place.page === "profile", onPress: () => go({ page: "profile" }) },
        ]}
      />
    </YStack>
  );

  return (
    <Page header={header}>
      {place.page === "linkedDevices" ? <SessionsPage onLogOut={onLogOut} />
        : place.page === "keychain" ? <KeychainPage />
          : place.page === "profile" ? <ProfilePage account={account} />
            : <PreferencesPage />}
    </Page>
  );
}

/** Leaving Organizations discards its snapshot. Reopening the section reads the current memberships. */
function OrganizationsHome({ place, restored, go, openOrganization, sections, connectorSelections, onConnectorSelectionChange }: {
  readonly place: OrganizationsPlace;
  readonly restored?: boolean;
  readonly go: (place: Place) => void;
  readonly openOrganization: (name: string, tab: OrganizationTab) => void;
  readonly sections: React.ReactNode;
  readonly connectorSelections: ReadonlyMap<string, ConnectorSelection>;
  readonly onConnectorSelectionChange: (name: string, selection: ConnectorSelection) => void;
}) {
  const organizations = useOrganizations({ go });
  const { state } = organizations;
  useEffect(() => {
    if (restored && place.page === "organization" && state.status === "shown" &&
      !state.organizations.some(({ name }) => name === place.name)) go({ page: "organizations" });
  }, [restored, place, state, go]);
  return (
    <OrganizationsPage place={place} go={go} openOrganization={openOrganization} organizations={organizations} sections={sections}
      connectorSelections={connectorSelections} onConnectorSelectionChange={onConnectorSelectionChange} />
  );
}
