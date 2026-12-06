import { useEffect, useRef, useState } from "react";
import { isAccountPlace, isCommunityPlace, usePlace, type AccountPlace, type CommunityPlace, type OrganizationsPlace, type Place } from "../place";
import { type Account } from "../session";
import { TabStrip } from "../theme/TabStrip";
import { KeychainPage } from "./KeychainPage";
import { YStack } from "../theme/tamagui";
import { SessionsPage } from "./SessionsPage";
import { OrganizationsPage, OrganizationsStrip, useOrganizations } from "./OrganizationsPage";
import { PreferencesPage } from "./PreferencesPage";
import { ProfilePage } from "./ProfilePage";
import { CommunityHome } from "./CommunityHome";
import type { ConnectorSelection } from "./OrganizationConnectors";
import { Page } from "./Screen";


export function HomePage({ account, onLogOut }: {
  readonly account: Account;
  readonly onLogOut: () => void;
}) {
  const { place, go } = usePlace();
  const accountPlace = isAccountPlace(place);
  const communityPlace = isCommunityPlace(place);
  const lastPlace = useRef<{ account: AccountPlace; organizations: OrganizationsPlace; community: CommunityPlace }>({
    account: { page: "linkedDevices" },
    organizations: { page: "organizations" },
    community: { page: "communityWorkflows" },
  });
  const [connectorSelections, setConnectorSelections] = useState<ReadonlyMap<string, ConnectorSelection>>(() => new Map());

  useEffect(() => {
    if (isAccountPlace(place)) lastPlace.current.account = place;
    else if (isCommunityPlace(place)) lastPlace.current.community = place;
    else lastPlace.current.organizations = place;
  }, [place]);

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
  if (!accountPlace) return <OrganizationsHome place={place} go={go} sections={sections}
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
function OrganizationsHome({ place, go, sections, connectorSelections, onConnectorSelectionChange }: {
  readonly place: OrganizationsPlace;
  readonly go: (place: Place) => void;
  readonly sections: React.ReactNode;
  readonly connectorSelections: ReadonlyMap<string, ConnectorSelection>;
  readonly onConnectorSelectionChange: (name: string, selection: ConnectorSelection) => void;
}) {
  const organizations = useOrganizations({ go });
  return (
    <Page header={<YStack>{sections}<OrganizationsStrip place={place} go={go} organizations={organizations} /></YStack>}>
      <OrganizationsPage place={place} go={go} organizations={organizations}
        connectorSelections={connectorSelections} onConnectorSelectionChange={onConnectorSelectionChange} />
    </Page>
  );
}
