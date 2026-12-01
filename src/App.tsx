import { useCallback, useEffect, useRef, useState } from "react";
import { useHoldRestart } from "./appUpdate";
import { useDeviceCheckIn } from "./deviceCheckIn/checkIns";
import { onForeground } from "./foreground";
import { AddThisPhonePage } from "./pages/AddThisPhonePage";
import { ApproveSignInRequestPage } from "./pages/ApproveSignInRequestPage";
import { HomePage } from "./pages/HomePage";
import { Page, Screen } from "./pages/Screen";
import { SignInPage } from "./pages/SignInPage";
import { failureOf, isSessionEnded } from "./problem";
import { loadAccount, signOut, type Account } from "./session";
import { onSessionEnded } from "./sessionState";
import { useVisit } from "./signInRequestLink";
import { ThemeProvider } from "./theme";
import { ActionButton, ErrorText, PageContent } from "./theme/components";
import { Spinner, YStack } from "./theme/tamagui";

type State =
  | { readonly status: "starting" | "signingOut" | "signedOut" }
  | { readonly status: "signedIn"; readonly account: Account; readonly checking?: boolean; readonly problem?: string }
  | { readonly status: "failed"; readonly message: string };

export default function App() {
  useDeviceCheckIn();
  const { visit, goHome } = useVisit();
  const [state, setState] = useState<State>({ status: "starting" });
  const generation = useRef(0);
  const checking = useRef(false);
  const deliberateSignOut = useRef(false);
  useHoldRestart(state.status === "signingOut");

  const refresh = useCallback(async (force = false) => {
    if ((!force && checking.current) || deliberateSignOut.current) return;
    checking.current = true;
    const current = ++generation.current;
    setState((previous) => previous.status === "signedIn" ? { ...previous, checking: true }
      : previous.status === "signedOut" && !force ? previous : { status: "starting" });
    try {
      const account = await loadAccount();
      if (current === generation.current) setState(account === undefined ? { status: "signedOut" } : { status: "signedIn", account });
    } catch (cause) {
      if (current === generation.current) {
        if (isSessionEnded(cause)) setState({ status: "signedOut" });
        else {
          const message = failureOf(cause);
          setState((previous) => previous.status === "signedIn" ? { ...previous, checking: false, problem: message } : { status: "failed", message });
        }
      }
    } finally {
      if (current === generation.current) checking.current = false;
    }
  }, []);

  useEffect(() => {
    const stop = onSessionEnded(() => {
      ++generation.current;
      checking.current = false;
      goHome();
      setState({ status: "signedOut" });
    });
    void refresh();
    const stopForeground = onForeground(() => void refresh());
    return () => { stop(); stopForeground(); };
  }, [goHome, refresh]);

  const signedIn = useCallback(async () => {
    goHome();
    await refresh(true);
  }, [goHome, refresh]);

  const leave = async (account: Account) => {
    const current = ++generation.current;
    deliberateSignOut.current = true;
    checking.current = false;
    setState({ status: "signingOut" });
    try {
      await signOut();
      if (current === generation.current) {
        goHome();
        setState({ status: "signedOut" });
      }
    } catch (cause) {
      if (current === generation.current) setState({ status: "signedIn", account, problem: `Sign out: ${failureOf(cause)}` });
    } finally {
      deliberateSignOut.current = false;
    }
  };

  const account = state.status === "signedIn" ? state.account : undefined;
  const pending = state.status === "signedIn" && state.checking === true;
  const page = visit?.kind === "approve"
    ? <ApproveSignInRequestPage key={visit.requestId} visit={visit} signedIn={account !== undefined} onApproved={signedIn} />
    : visit?.kind === "addPhone"
      ? <AddThisPhonePage key={visit.link.requestId} link={visit.link} />
      : account !== undefined
        ? <HomePage account={account} onSignOut={() => void leave(account)} />
        : <Page><SignInPage onSignedIn={signedIn} /></Page>;

  return (
    <ThemeProvider signedIn={account !== undefined}>
      <Screen sessionProblem={state.status === "signedIn" && !pending ? state.problem : undefined}>
        {state.status === "starting" || state.status === "signingOut" ? <Waiting />
          : state.status === "failed" ? <Page><PageContent>
            <ErrorText>{state.message}</ErrorText>
            <ActionButton emphasis="primary" onPress={() => void refresh()}>Retry</ActionButton>
          </PageContent></Page>
            : <>
              {/* Keep drafts and approval flows mounted during a foreground check. */}
              <YStack style={{ flex: 1, display: pending ? "none" : "flex" }}>{page}</YStack>
              {pending ? <Waiting /> : null}
            </>}
      </Screen>
    </ThemeProvider>
  );
}

const Waiting = () => <Page><PageContent><Spinner color="color" /></PageContent></Page>;
