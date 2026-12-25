import { api } from "@jive-sh/server-client";
import { Option } from "effect";
import { hasData, LiveSession, useLiveQuery } from "./liveQueries";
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
import { usePasskeyProviderSync } from "./passkeyProvider/usePasskeyProviderSync";
import { usePublicReview } from "./publicReview";
import { failureOf, isSessionEnded } from "./problem";
import { recordSessionActivity } from "./server";
import { loadSession, savedSession, signOut, type Session } from "./session";
import { endSession, onSessionEnded } from "./sessionState";
import { useVisit } from "./signInRequestLink";
import { ThemeProvider } from "./theme";
import { ActionButton, ErrorText, PageContent } from "./theme/components";
import { Spinner, YStack } from "./theme/tamagui";

type State =
  | { readonly status: "starting" | "signingOut" | "signedOut" }
  | { readonly status: "signedIn"; readonly session: Session; readonly problem?: string }
  | { readonly status: "failed"; readonly message: string };

export default function App() {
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
    // Returning to Jive leaves the open page on screen while its session is checked. A new sign-in may be another
    // account, so it always replaces the page.
    setState((previous) => foreground && (previous.status === "signedIn" || previous.status === "signedOut") ? previous : { status: "starting" });
    try {
      const session = await loadSession(foreground);
      if (current === generation.current) setState(session === undefined ? { status: "signedOut" } : { status: "signedIn", session });
    } catch (cause) {
      if (current === generation.current) {
        if (isSessionEnded(cause)) setState({ status: "signedOut" });
        else {
          const message = failureOf(cause);
          setState((previous) => previous.status === "signedIn" ? { ...previous, problem: message } : { status: "failed", message });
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
    let mounted = true;
    // The next launch opens on what the last one saved. The session is then checked as on every return to the app.
    void savedSession().catch(() => Option.none<Session>()).then((maybeSaved) => {
      if (!mounted) return;
      if (Option.isSome(maybeSaved)) {
        setState((previous) => previous.status === "starting" ? { status: "signedIn", session: maybeSaved.value } : previous);
      }
      void refresh();
    });
    const stopForeground = onForeground(() => void refresh());
    return () => { mounted = false; stop(); stopForeground(); };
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
  const liveAccount = hasData(account) ? account.data : undefined;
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
  usePasskeyProviderSync(session);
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
      <Screen sessionProblem={state.status === "signedIn" ? state.problem : undefined}>
        {state.status === "starting" || state.status === "signingOut" || !preferences.ready ? <Waiting />
          : state.status === "failed" ? <Page><PageContent>
            <ErrorText>{state.message}</ErrorText>
            <ActionButton emphasis="primary" onPress={() => void refresh()}>Retry</ActionButton>
          </PageContent></Page>
            : <YStack flex={1} onTouchStart={Platform.OS === "web" ? undefined : activity}><LiveSession.Provider value={token}>{page}</LiveSession.Provider></YStack>}
      </Screen>
    </ThemeProvider>
  );
}

const Waiting = () => <Page><PageContent><Spinner color="color" /></PageContent></Page>;
