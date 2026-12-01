import { useCallback, useEffect, useRef, useState } from "react";
import { useHoldRestart } from "../appUpdate";
import { isAccountPlace, usePlace, type OrganizationsPlace, type Place } from "../place";
import { loadAccount, signOut, type Account } from "../session";
import { failureOf } from "../problem";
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
  | { readonly status: "signedIn"; readonly account: Account; readonly generation: number; readonly problem?: string }
  | { readonly status: "failed"; readonly message: string };

/**
 * The home screen, under two levels of tabs like ozy-app's navbar: Account and Organizations, then Linked Devices,
 * Keychain and Preferences, or the organization selector and the chosen organization's own tabs. Nothing below them repeats the name of the open tab. Signed out there are
 * no tabs, only the sign-in page (`SignInPage`). On the website the open page is the address (`place`).
 */
export function HomePage({ onSignedIn }: { readonly onSignedIn: () => void }) {
  const { place, go } = usePlace();
  const [state, setState] = useState<State>({ status: "starting" });
  const generation = useRef(0);
  useHoldRestart(state.status === "signingOut");

  const refresh = useCallback(async () => {
    const current = ++generation.current;
    try {
      const account = await loadAccount();
      if (current !== generation.current) return;
      setState(account === undefined ? { status: "signedOut" } : { status: "signedIn", account, generation: current });
    } catch (cause) {
      if (current === generation.current) setState({ status: "failed", message: failureOf(cause) });
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (state.status === "signedIn") onSignedIn();
  }, [state.status, onSignedIn]);

  const leave = useCallback(async (account: Account) => {
    const current = ++generation.current;
    setState({ status: "signingOut" });
    try {
      await signOut();
    } catch (cause) {
      if (current === generation.current) setState({ status: "signedIn", account, generation: current, problem: `Sign out: ${failureOf(cause)}` });
      return;
    }
    if (current === generation.current) await refresh();
  }, [refresh]);

  if (state.status === "signedIn") {
    return <SignedInHome key={state.generation} state={state} place={place} go={go} onSignOut={() => void leave(state.account)} />;
  }
  return (
    <Page>
      {state.status === "starting" || state.status === "signingOut" ? <PageContent><Spinner color="color" /></PageContent> : null}
      {state.status === "signedOut" ? <SignInPage onSignedIn={refresh} /> : null}
      {state.status === "failed" ? <><PageContent><ErrorText>{state.message}</ErrorText></PageContent><SignInPage onSignedIn={refresh} /></> : null}
    </Page>
  );
}

/** The signed-in subtree owns all account data and is remounted for each session generation. */
function SignedInHome({ state, place, go, onSignOut }: {
  readonly state: Extract<State, { status: "signedIn" }>;
  readonly place: Place;
  readonly go: (place: Place) => void;
  readonly onSignOut: () => void;
}) {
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
  const problem = state.problem === undefined ? null : <PageColumn><ErrorText text="left" px="4">{state.problem}</ErrorText></PageColumn>;
  if (!accountPlace) return <OrganizationsHome place={place} go={go} sections={sections} problem={problem} />;
  const header = (
    <YStack>
      {sections}
      <TabStrip
        label="Account"
        tabs={[
          { key: "linkedDevices", label: "Linked Devices", selected: place.page === "linkedDevices", onPress: () => go({ page: "linkedDevices" }) },
          { key: "keychain", label: "Keychain", selected: place.page === "keychain", onPress: () => go({ page: "keychain" }) },
          { key: "preferences", label: "Preferences", selected: place.page === "preferences", onPress: () => go({ page: "preferences" }) },
        ]}
      />
    </YStack>
  );

  return (
    <Page header={header}>
      {problem}
      {place.page === "linkedDevices" ? <LinkedDevicesPage onSignOut={onSignOut} />
        : place.page === "keychain" ? <KeychainPage />
          : <PreferencesPage account={state.account} />}
    </Page>
  );
}

/** Leaving Organizations discards its snapshot. Reopening the section reads the current memberships. */
function OrganizationsHome({ place, go, sections, problem }: {
  readonly place: OrganizationsPlace;
  readonly go: (place: Place) => void;
  readonly sections: React.ReactNode;
  readonly problem: React.ReactNode;
}) {
  const organizations = useOrganizations({ go });
  return (
    <Page header={<YStack>{sections}<OrganizationsStrip place={place} go={go} organizations={organizations} /></YStack>}>
      {problem}
      <OrganizationsPage place={place} organizations={organizations} />
    </Page>
  );
}
