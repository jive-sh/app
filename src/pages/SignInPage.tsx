import { Option } from "effect";
import { useCallback, useState } from "react";
import { Platform } from "react-native";
import { useHoldRestart } from "../appUpdate";
import { ignore } from "../ignore";
import { formatProblem } from "../problem";
import { createAccount, signIn } from "../session";
import { ErrorText, Note, PageButton, PageContent, Panel } from "../theme/components";
import { drawSome } from "../theme/drawSome";
import { Spinner } from "../theme/tamagui";
import { InstallAppPanel } from "./InstallAppPanel";

type State = { readonly status: "ready"; readonly maybeProblem: Option.Option<string> } | { readonly status: "working"; readonly label: string };

/**
 * Signed out: create an account or sign in. There is no form: creating an account creates a passkey and nothing else,
 * and its handle is derived on the server.
 */
export function SignInPage({ onSignedIn }: { readonly onSignedIn: () => Promise<void> }) {
  const [state, setState] = useState<State>({ status: "ready", maybeProblem: Option.none() });
  useHoldRestart("signIn", state.status === "working");

  const run = useCallback(
    async (label: string, whatFailed: string, action: () => Promise<unknown>) => {
      setState({ status: "working", label });
      try {
        await action();
        await onSignedIn();
      } catch (cause) {
        setState({ status: "ready", maybeProblem: formatProblem(cause, whatFailed) });
      }
    },
    [onSignedIn],
  );

  return (
    <PageContent>
      {state.status === "working" ? (
        <Panel>
          <Spinner color="color" />
          <Note>{state.label}</Note>
        </Panel>
      ) : (
        <Panel>
          <PageButton
            emphasis="primary"
            onPress={() => {
              run("Creating passkey", "Couldn’t create your account.", createAccount).catch(ignore);
            }}
          >
            Create an account
          </PageButton>
          <PageButton
            emphasis="secondary"
            onPress={() => {
              run("Signing in", "Couldn’t sign in.", signIn).catch(ignore);
            }}
          >
            Sign in
          </PageButton>
          {drawSome(state.maybeProblem, (problem) => (
            <ErrorText>{problem}</ErrorText>
          ))}
        </Panel>
      )}
      {Platform.OS === "web" && <InstallAppPanel />}
    </PageContent>
  );
}
