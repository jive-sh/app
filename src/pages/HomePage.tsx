import { isAccountPlace, usePlace, type OrganizationsPlace, type Place } from "../place";
import { type Account } from "../session";
import { TabStrip } from "../theme/TabStrip";
import { KeychainPage } from "./KeychainPage";
import { YStack } from "../theme/tamagui";
import { LinkedDevicesPage } from "./LinkedDevicesPage";
import { OrganizationsPage, OrganizationsStrip, useOrganizations } from "./OrganizationsPage";
import { PreferencesPage } from "./PreferencesPage";
import { ProfilePage } from "./ProfilePage";
import { Page } from "./Screen";


export function HomePage({ account, onSignOut }: {
  readonly account: Account;
  readonly onSignOut: () => void;
}) {
  const { place, go } = usePlace();
  const accountPlace = isAccountPlace(place);
  const sections = (
    <TabStrip
      label="Sections"
      first
      tabs={[
        { key: "account", label: "Account", selected: accountPlace, onPress: () => go({ page: "linkedDevices" }) },
        { key: "organizations", label: "Organizations", selected: !accountPlace, onPress: () => go({ page: "organizations" }) },
      ]}
    />
  );
  if (!accountPlace) return <OrganizationsHome place={place} go={go} sections={sections} />;
  const header = (
    <YStack>
      {sections}
      <TabStrip
        label="Account"
        compact
        tabs={[
          { key: "linkedDevices", label: "Linked Devices", selected: place.page === "linkedDevices", onPress: () => go({ page: "linkedDevices" }) },
          { key: "keychain", label: "Keychain", selected: place.page === "keychain", onPress: () => go({ page: "keychain" }) },
          { key: "preferences", label: "Preferences", selected: place.page === "preferences", onPress: () => go({ page: "preferences" }) },
          { key: "profile", label: "Profile", selected: place.page === "profile", onPress: () => go({ page: "profile" }) },
        ]}
      />
    </YStack>
  );

  return (
    <Page header={header}>
      {place.page === "linkedDevices" ? <LinkedDevicesPage onSignOut={onSignOut} />
        : place.page === "keychain" ? <KeychainPage />
          : place.page === "profile" ? <ProfilePage />
            : <PreferencesPage account={account} />}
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
