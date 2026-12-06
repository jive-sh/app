import { ConvexProvider } from "convex/react";
import { api } from "@jive-sh/server-client";
import { LiveSession, liveClient, useLiveQuery } from "./liveQueries";
import { Platform } from "react-native";
import { useCallback, useEffect, useRef, useState } from "react";
import { useAccountPreferences } from "./accountPreferences";
import { useHoldRestart } from "./appUpdate";
import { useDeviceCheckIn } from "./deviceCheckIn/checkIns";
import { onForeground } from "./foreground";
import { AddThisPhonePage } from "./pages/AddThisPhonePage";
import { ApproveSignInRequestPage } from "./pages/ApproveSignInRequestPage";
import { HomePage } from "./pages/HomePage";
import { Page, Screen } from "./pages/Screen";
import { SignInPage } from "./pages/SignInPage";
import { usePublicReview } from "./publicReview";
import { failureOf, isSessionEnded } from "./problem";
import { recordSessionActivity } from "./server";
import { loadSession, signOut, type Session } from "./session";
import { endSession, onSessionEnded } from "./sessionState";
import { useVisit } from "./signInRequestLink";
import { ThemeProvider } from "./theme";
import { ActionButton, ErrorText, PageContent } from "./theme/components";
import { Spinner, YStack } from "./theme/tamagui";

type State =
  | { readonly status: "starting" | "signingOut" | "signedOut" }
  | { readonly status: "signedIn"; readonly session: Session; readonly checking?: boolean; readonly problem?: string }
  | { readonly status: "failed"; readonly message: string };

export default function App() {
  return <ConvexProvider client={liveClient}><AppContent /></ConvexProvider>;
}

function AppContent() {
  useDeviceCheckIn();
  const { visit, goHome } = useVisit();
  const [state, setState] = useState<State>({ status: "starting" });
  const generation = useRef(0);
  const checking = useRef(false);
  const deliberateSignOut = useRef(false);
  useHoldRestart(state.status === "signingOut");

  const refresh = useCallback(async (reason: "foreground" | "signedIn" = "foreground") => {
    const foreground = reason === "foreground";
    if ((foreground && checking.current) || deliberateSignOut.current) return;
    checking.current = true;
    const current = ++generation.current;
    setState((previous) => previous.status === "signedIn" ? { ...previous, checking: true }
      : previous.status === "signedOut" && foreground ? previous : { status: "starting" });
    try {
      const session = await loadSession(foreground);
      if (current === generation.current) setState(session === undefined ? { status: "signedOut" } : { status: "signedIn", session });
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
    await refresh("signedIn");
  }, [goHome, refresh]);

  const approved = useCallback((keptSession: boolean) => {
    if (keptSession) goHome();
    else void signedIn();
  }, [goHome, signedIn]);

  const leave = async (session: Session) => {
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
      if (current === generation.current) setState({ status: "signedIn", session, problem: `Log out: ${failureOf(cause)}` });
    } finally {
      deliberateSignOut.current = false;
    }
  };

  const opened = state.status === "signedIn" ? state.session : undefined;
  const token = opened?.token;
  const account = useLiveQuery(api.accounts.me, token === undefined ? "skip" : { sessionToken: token });
  const liveAccount = account.status === "success" ? account.data : undefined;
  useEffect(() => {
    if (token !== undefined && liveAccount === null) void endSession(token);
  }, [token, liveAccount]);
  const session = opened === undefined || liveAccount === null ? undefined
    : liveAccount === undefined ? opened : { ...opened, account: liveAccount };
  const activity = useCallback(() => {
    if (token !== undefined) recordSessionActivity(token);
  }, [token]);
  useEffect(() => {
    if (Platform.OS !== "web" || token === undefined) return;
    const record = (event: Event) => { if (event.isTrusted) activity(); };
    window.addEventListener("pointerdown", record, true);
    window.addEventListener("keydown", record, true);
    return () => {
      window.removeEventListener("pointerdown", record, true);
      window.removeEventListener("keydown", record, true);
    };
  }, [activity, token]);
  const preferences = useAccountPreferences(session);
  const pending = state.status === "signedIn" && state.checking === true;
  const review = usePublicReview();
  const page = review !== null ? <Page>{review}</Page>
    : visit?.kind === "approve"
    ? <ApproveSignInRequestPage key={visit.requestId} visit={visit} sessionToken={token} onApproved={approved} />
    : visit?.kind === "addPhone"
      ? <AddThisPhonePage key={visit.link.requestId} link={visit.link} onDone={signedIn} />
      : session !== undefined
        ? <HomePage account={session.account} onLogOut={() => void leave(session)} />
        : <Page><SignInPage onSignedIn={signedIn} /></Page>;

  return (
    <ThemeProvider preferences={preferences}>
      <Screen sessionProblem={state.status === "signedIn" && !pending ? state.problem : undefined}>
        {state.status === "starting" || state.status === "signingOut" || !preferences.ready ? <Waiting />
          : state.status === "failed" ? <Page><PageContent>
            <ErrorText>{state.message}</ErrorText>
            <ActionButton emphasis="primary" onPress={() => void refresh()}>Retry</ActionButton>
          </PageContent></Page>
            : <>
              {/* Keep drafts and approval flows mounted during a foreground check. */}
              <YStack onTouchStart={Platform.OS === "web" ? undefined : activity} style={{ flex: 1, display: pending ? "none" : "flex" }}><LiveSession.Provider value={token}>{page}</LiveSession.Provider></YStack>
              {pending ? <Waiting /> : null}
            </>}
      </Screen>
    </ThemeProvider>
  );
}

const Waiting = () => <Page><PageContent><Spinner color="color" /></PageContent></Page>;
