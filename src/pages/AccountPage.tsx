import { useCallback, useEffect, useState } from "react";
import { Platform } from "react-native";
import { Spinner } from "../theme/tamagui";
import { useHoldRestart } from "../appUpdate";
import { phoneApproval } from "../phoneApproval";
import { createAccount, loadAccount, messageOf, signIn, signOut, type Account } from "../session";
import { ActionButton, ErrorText, Heading, Note, PageContent, Panel, Subtitle, Title } from "../theme/components";
import { AddPhonePanel } from "./AddPhonePanel";
import { AppearancePanel } from "./AppearancePanel";
import { InstallAppPanel } from "./InstallAppPanel";
import { MachinesPanel } from "./MachinesPanel";
import { PhoneApprovalPanel } from "./PhoneApprovalPanel";
import { SecurityKeyPanel } from "./SecurityKeyPanel";

type State =
  | { readonly status: "starting" }
  | { readonly status: "anonymous" }
  | { readonly status: "working"; readonly label: string }
  /** `problem` is why the last sign-out failed: the session is still there. */
  | { readonly status: "signed-in"; readonly account: Account; readonly problem?: string }
  | { readonly status: "failed"; readonly message: string };

/**
 * The Accounts tab, at `/`: create an account or sign in. There is no form: creating an account creates a passkey and
 * nothing else, and the handle shown afterwards is derived on the server, so the person only approves a passkey.
 * Reached at `/login` too, the login page: once signed in, `onSignedIn` takes the person home to `/`. Signed in, it
 * also shows the Security key, Phone approval and the account's machines; signed in or not, it offers the appearance
 * choice.
 */
export function AccountPage({ onSignedIn }: { readonly onSignedIn: () => void }) {
  const [state, setState] = useState<State>({ status: "starting" });
  useHoldRestart(state.status === "working");

  const refresh = useCallback(async () => {
    try {
      const account = await loadAccount();
      setState(account === undefined ? { status: "anonymous" } : { status: "signed-in", account });
    } catch (cause) {
      setState({ status: "failed", message: messageOf(cause) });
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (state.status === "signed-in") onSignedIn();
  }, [state.status, onSignedIn]);

  const run = useCallback(async (label: string, action: () => Promise<unknown>) => {
    setState({ status: "working", label });
    try {
      await action();
      await refresh();
    } catch (cause) {
      setState({ status: "failed", message: messageOf(cause) });
    }
  }, [refresh]);

  const leave = useCallback(async (account: Account) => {
    setState({ status: "working", label: "Signing out" });
    try {
      await signOut();
    } catch (cause) {
      setState({ status: "signed-in", account, problem: `Jive could not sign out: ${messageOf(cause)}` });
      return;
    }
    await refresh();
  }, [refresh]);

  return (
    <PageContent>
      <Title>Jive</Title>
      <Subtitle>Connect your integrations and ship.</Subtitle>

      {state.status === "starting" || state.status === "working" ? (
        <Panel>
          <Spinner color="color" />
          <Note>{state.status === "working" ? state.label : "Checking your session"}</Note>
        </Panel>
      ) : null}

      {state.status === "signed-in" ? (
        <Panel>
          <Heading aria-label="Signed in as">{state.account.username}</Heading>
          <Note>{state.account.passkeys.length === 1 ? "1 passkey" : `${state.account.passkeys.length} passkeys`}</Note>
          <ActionButton emphasis="secondary" onPress={() => void leave(state.account)}>Sign out</ActionButton>
          {state.problem !== undefined ? <ErrorText mt="0">{state.problem}</ErrorText> : null}
        </Panel>
      ) : null}

      {state.status === "signed-in" ? <SecurityKeyPanel /> : null}

      {state.status === "signed-in" ? <MachinesPanel /> : null}

      {state.status === "signed-in" ? (phoneApproval.supported ? <PhoneApprovalPanel /> : <AddPhonePanel />) : null}

      {state.status === "anonymous" || state.status === "failed" ? (
        <Panel>
          <ActionButton emphasis="primary" onPress={() => void run("Creating your passkey", () => createAccount())}>Create an account</ActionButton>
          <ActionButton emphasis="secondary" onPress={() => void run("Waiting for your passkey", () => signIn())}>Sign in</ActionButton>
          <Note>No password. Your passkey is the account.</Note>
        </Panel>
      ) : null}

      {state.status === "failed" ? <ErrorText>{state.message}</ErrorText> : null}

      <AppearancePanel />

      {Platform.OS === "web" ? <InstallAppPanel /> : null}
    </PageContent>
  );
}
