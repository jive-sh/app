import { isAccountPlace, usePlace, type OrganizationsPlace, type Place } from "../place";
import { type Account } from "../session";
import { TabStrip } from "../theme/TabStrip";
import { KeychainPage } from "./KeychainPage";
import { YStack } from "../theme/tamagui";
import { SessionsPage } from "./SessionsPage";
import { OrganizationsPage, OrganizationsStrip, useOrganizations } from "./OrganizationsPage";
import { PreferencesPage } from "./PreferencesPage";
import { ProfilePage } from "./ProfilePage";
import { CommunityWorkflows } from "./CommunityWorkflows";
import { Page } from "./Screen";


export function HomePage({ account, checked, onLogOut }: {
  readonly account: Account;
  readonly checked: number;
  readonly onLogOut: () => void;
}) {
  const { place, go } = usePlace();
  const accountPlace = isAccountPlace(place);
  const communityPlace = place.page === "communityWorkflows";
  const openCommunity = () => { if (!communityPlace) go({ page: "communityWorkflows" }); };
  const sections = (
    <TabStrip
      label="Sections"
      first
      tabs={[
        { key: "account", label: "Account", selected: accountPlace, onPress: () => go({ page: "linkedDevices" }) },
        { key: "organizations", label: "Organizations", selected: !accountPlace && !communityPlace, onPress: () => go({ page: "organizations" }) },
        { key: "community", label: "Community", selected: communityPlace, onPress: openCommunity },
      ]}
    />
  );
  if (communityPlace) return (
    <Page header={<YStack>
      {sections}
      <TabStrip label="Community" tabs={[{ key: "workflows", label: "Workflows", selected: true, onPress: openCommunity }]} />
    </YStack>}>
      <CommunityWorkflows />
    </Page>
  );
  if (!accountPlace) return <OrganizationsHome place={place} go={go} sections={sections} />;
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
      {place.page === "linkedDevices" ? <SessionsPage checked={checked} onLogOut={onLogOut} />
        : place.page === "keychain" ? <KeychainPage />
          : place.page === "profile" ? <ProfilePage account={account} />
            : <PreferencesPage />}
    </Page>
  );
}

/** Leaving Organizations discards its snapshot. Reopening the section reads the current memberships. */
function OrganizationsHome({ place, go, sections }: {
  readonly place: OrganizationsPlace;
  readonly go: (place: Place) => void;
  readonly sections: React.ReactNode;
}) {
  const organizations = useOrganizations({ go });
  return (
    <Page header={<YStack>{sections}<OrganizationsStrip place={place} go={go} organizations={organizations} /></YStack>}>
      <OrganizationsPage place={place} organizations={organizations} />
    </Page>
  );
}
