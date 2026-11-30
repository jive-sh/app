import { useCallback, useState } from "react";
import { Platform } from "react-native";
import { useHoldRestart } from "../appUpdate";
import { createAccount, messageOf, signIn } from "../session";
import { ActionButton, ErrorText, Note, PageContent, Panel } from "../theme/components";
import { Spinner } from "../theme/tamagui";
import { AppearanceSetting } from "./AppearanceSetting";
import { InstallAppPanel } from "./InstallAppPanel";

type State =
  | { readonly status: "ready"; readonly problem?: string }
  | { readonly status: "working"; readonly label: string };

/**
 * Signed out: create an account or sign in. There is no form: creating an account creates a passkey and nothing else,
 * and its handle is derived on the server. Appearance is here too, since it is this device's and needs no account.
 */
export function SignInPage({ onSignedIn }: { readonly onSignedIn: () => Promise<void> }) {
  const [state, setState] = useState<State>({ status: "ready" });
  useHoldRestart(state.status === "working");

  const run = useCallback(async (label: string, action: () => Promise<unknown>) => {
    setState({ status: "working", label });
    try {
      await action();
      await onSignedIn();
    } catch (cause) {
      setState({ status: "ready", problem: messageOf(cause) });
    }
  }, [onSignedIn]);

  return (
    <PageContent>
      {state.status === "working" ? (
        <Panel>
          <Spinner color="color" />
          <Note>{state.label}</Note>
        </Panel>
      ) : (
        <Panel>
          <ActionButton emphasis="primary" onPress={() => void run("Creating your passkey", () => createAccount())}>Create an account</ActionButton>
          <ActionButton emphasis="secondary" onPress={() => void run("Waiting for your passkey", () => signIn())}>Sign in</ActionButton>
          <Note>No password. Your passkey is the account.</Note>
          {state.problem !== undefined ? <ErrorText>{state.problem}</ErrorText> : null}
        </Panel>
      )}
      <Panel items="stretch"><AppearanceSetting /></Panel>
      {Platform.OS === "web" ? <InstallAppPanel /> : null}
    </PageContent>
  );
}
