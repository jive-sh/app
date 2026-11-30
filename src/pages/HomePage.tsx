import { XStack, YStack } from "../theme/tamagui";
import { tabOf, usePlace, type Tab } from "../place";
import { ActionButton } from "../theme/components";
import { AccountPage } from "./AccountPage";
import { OrganizationsPage } from "./OrganizationsPage";

const TABS: ReadonlyArray<{ readonly tab: Tab; readonly label: string }> = [
  { tab: "accounts", label: "Accounts" },
  { tab: "organizations", label: "Organizations" },
];

/**
 * The home screen, laid out like ozy-app's navbar (Alex, 2026-11-29: "the top tabs are "Accounts" and
 * "Organizations""): a full-width row of equal tabs at the top, the selected one filled and the other outlined, and
 * under it the selected tab's page. Accounts is the account, its Security key, Phone approval, Machines and
 * Appearance; Organizations chooses one organization, or + New, from a dropdown (`OrganizationsPage`). On the website
 * the open tab and organization are the address (`place`), so a link opens them.
 */
export function HomePage({ onSignedIn }: { readonly onSignedIn: () => void }) {
  const { place, go } = usePlace();
  const openTab = tabOf(place);
  return (
    <YStack grow={1} shrink={0}>
      <XStack role="tablist" aria-label="Sections" gap="2" px="4" pt="2" self="stretch">
        {TABS.map(({ tab, label }) => (
          <ActionButton
            key={tab}
            role="tab"
            selected={tab === openTab}
            grow
            emphasis={tab === openTab ? "primary" : "secondary"}
            onPress={() => go(tab === "accounts" ? { page: "accounts" } : { page: "organizations" })}
          >
            {label}
          </ActionButton>
        ))}
      </XStack>
      {place.page === "accounts" ? <AccountPage onSignedIn={onSignedIn} /> : <OrganizationsPage place={place} go={go} />}
    </YStack>
  );
}
