import { useCallback, useEffect, useRef, useState } from "react";
import { AppState, Platform } from "react-native";
import { useHoldRestart } from "./appUpdate";
import { useDeviceCheckIn } from "./deviceCheckIn/checkIns";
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
  return <ThemeProvider><Screen><OpenPage /></Screen></ThemeProvider>;
}

function OpenPage() {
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
      if (current === generation.current) setState(isSessionEnded(cause) ? { status: "signedOut" } : { status: "failed", message: failureOf(cause) });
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
    const active = AppState.addEventListener("change", (state) => { if (state === "active") void refresh(); });
    const visible = () => { if (document.visibilityState === "visible") void refresh(); };
    const focused = () => void refresh();
    if (Platform.OS === "web") {
      document.addEventListener("visibilitychange", visible);
      window.addEventListener("focus", focused);
      window.addEventListener("popstate", focused);
    }
    return () => {
      stop();
      active.remove();
      if (Platform.OS === "web") {
        document.removeEventListener("visibilitychange", visible);
        window.removeEventListener("focus", focused);
        window.removeEventListener("popstate", focused);
      }
    };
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

  if (state.status === "starting" || state.status === "signingOut") return <Waiting />;
  if (state.status === "failed") return (
    <Page><PageContent>
      <ErrorText>{state.message}</ErrorText>
      <ActionButton emphasis="primary" onPress={() => void refresh()}>Retry</ActionButton>
    </PageContent></Page>
  );

  const account = state.status === "signedIn" ? state.account : undefined;
  const pending = state.status === "signedIn" && state.checking === true;
  const page = visit?.kind === "approve"
    ? <ApproveSignInRequestPage key={visit.requestId} visit={visit} signedIn={account !== undefined} onApproved={signedIn} />
    : visit?.kind === "addPhone"
      ? <AddThisPhonePage key={visit.link.requestId} link={visit.link} />
      : state.status === "signedIn"
        ? <HomePage account={state.account} problem={state.problem} onNavigate={refresh} onSignOut={() => void leave(state.account)} />
        : <Page><SignInPage onSignedIn={signedIn} /></Page>;

  // Keep a valid draft and approval flow mounted while rechecking, but hide its content until the server answers.
  return <><YStack style={{ flex: 1, display: pending ? "none" : "flex" }}>{page}</YStack>{pending ? <Waiting /> : null}</>;
}

const Waiting = () => <Page><PageContent><Spinner color="color" /></PageContent></Page>;
