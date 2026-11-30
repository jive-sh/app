import { useCallback, useEffect, useState } from "react";
import { useHoldRestart } from "../appUpdate";
import { isAccountPlace, usePlace } from "../place";
import { loadAccount, messageOf, signOut, type Account } from "../session";
import { ErrorText, PageContent } from "../theme/components";
import { PageColumn } from "../theme/rows";
import { TabStrip } from "../theme/TabStrip";
import { Spinner, YStack } from "../theme/tamagui";
import { KeychainPage } from "./KeychainPage";
import { LinkedDevicesPage } from "./LinkedDevicesPage";
import { OrganizationsPage, OrganizationsStrip, useOrganizations } from "./OrganizationsPage";
import { PreferencesPage } from "./PreferencesPage";
import { Page } from "./Screen";
import { SignInPage } from "./SignInPage";

type State =
  | { readonly status: "starting" }
  | { readonly status: "signingOut" }
  | { readonly status: "signedOut" }
  /** `problem` is why the last sign-out failed: the session is still there. */
  | { readonly status: "signedIn"; readonly account: Account; readonly problem?: string }
  | { readonly status: "failed"; readonly message: string };

/**
 * The home screen, under two levels of tabs like ozy-app's navbar: Account and Organizations, then Linked Devices,
 * Keychain and Preferences, or the organization selector. Nothing below them repeats the name of the open tab. Signed out there are
 * no tabs, only the sign-in page (`SignInPage`). On the website the open page is the address (`place`).
 */
export function HomePage({ onSignedIn }: { readonly onSignedIn: () => void }) {
  const { place, go } = usePlace();
  const [state, setState] = useState<State>({ status: "starting" });
  useHoldRestart(state.status === "signingOut");

  const refresh = useCallback(async () => {
    try {
      const account = await loadAccount();
      setState(account === undefined ? { status: "signedOut" } : { status: "signedIn", account });
    } catch (cause) {
      setState({ status: "failed", message: messageOf(cause) });
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (state.status === "signedIn") onSignedIn();
  }, [state.status, onSignedIn]);

  const leave = useCallback(async (account: Account) => {
    setState({ status: "signingOut" });
    try {
      await signOut();
    } catch (cause) {
      setState({ status: "signedIn", account, problem: `Jive could not sign out: ${messageOf(cause)}` });
      return;
    }
    await refresh();
  }, [refresh]);

  const signedIn = state.status === "signedIn";
  const organizations = useOrganizations({ enabled: signedIn && !isAccountPlace(place), go });
  const header = signedIn ? (
    <YStack>
      <TabStrip
        label="Sections"
        first
        tabs={[
          { key: "account", label: "Account", selected: isAccountPlace(place), onPress: () => go({ page: "linkedDevices" }) },
          { key: "organizations", label: "Organizations", selected: !isAccountPlace(place), onPress: () => go({ page: "organizations" }) },
        ]}
      />
      {isAccountPlace(place) ? (
        <TabStrip
          label="Account"
          tabs={[
            { key: "linkedDevices", label: "Linked Devices", selected: place.page === "linkedDevices", onPress: () => go({ page: "linkedDevices" }) },
            { key: "keychain", label: "Keychain", selected: place.page === "keychain", onPress: () => go({ page: "keychain" }) },
            { key: "preferences", label: "Preferences", selected: place.page === "preferences", onPress: () => go({ page: "preferences" }) },
          ]}
        />
      ) : null}
      {isAccountPlace(place) ? null : <OrganizationsStrip place={place} go={go} organizations={organizations} />}
    </YStack>
  ) : undefined;

  return (
    <Page header={header}>
      {state.status === "starting" || state.status === "signingOut" ? <PageContent><Spinner color="color" /></PageContent> : null}
      {state.status === "signedOut" ? <SignInPage onSignedIn={refresh} /> : null}
      {state.status === "failed" ? <><PageContent><ErrorText>{state.message}</ErrorText></PageContent><SignInPage onSignedIn={refresh} /></> : null}
      {state.status === "signedIn" && state.problem !== undefined ? <PageColumn><ErrorText text="left" px="4">{state.problem}</ErrorText></PageColumn> : null}
      {state.status === "signedIn" ? (
        place.page === "linkedDevices" ? <LinkedDevicesPage account={state.account} onSignOut={() => void leave(state.account)} />
          : place.page === "keychain" ? <KeychainPage />
            : place.page === "preferences" ? <PreferencesPage />
              : <OrganizationsPage place={place} organizations={organizations} />
      ) : null}
    </Page>
  );
}
