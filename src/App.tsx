import { api } from "@jive-sh/server-client";
import { Option, pipe } from "effect";
import { dataOf, LiveSession, useLiveQuery, whenSignedIn } from "./liveQueries";
import { Platform } from "react-native";
import { useCallback, useEffect, useRef, useState } from "react";
import { useAccountPreferences } from "./accountPreferences";
import { useHoldRestart } from "./appUpdate";
import { useDeviceCheckIn } from "./deviceCheckIn/checkIns";
import { onForeground } from "./foreground";
import { ignore } from "./ignore";
import { AddThisPhonePage } from "./pages/AddThisPhonePage";
import { ApproveSignInRequestPage } from "./pages/ApproveSignInRequestPage";
import { HomePage } from "./pages/HomePage";
import { Page, Screen } from "./pages/Screen";
import { SignInPage } from "./pages/SignInPage";
import { usePasskeyProviderSync } from "./passkeyProvider/usePasskeyProviderSync";
import { usePublicReview } from "./publicReview";
import { describeFailure, formatFailure, isSessionEnded, type UserError } from "./problem";
import { recordSessionActivity } from "./server";
import { loadLiveSession, savedSession, signOut, type Session } from "./session";
import { CleanupUnfinished, endSession, onSessionEnded } from "./sessionState";
import { useVisit } from "./signInRequestLink";
import { useStableMaybe } from "./stableMaybe";
import { ThemeProvider } from "./theme";
import { ErrorText, Note, PageButton, PageContent } from "./theme/components";
import { Spinner, YStack } from "./theme/tamagui";

type State =
  | { readonly status: "starting" | "signingOut" | "signedOut" }
  | { readonly status: "signedIn"; readonly session: Session; readonly maybeProblem: Option.Option<string> }
  | { readonly status: "failed"; readonly error: UserError };

const signedInTo = (session: Session): State => ({ status: "signedIn", session, maybeProblem: Option.none() });
/** Signed out with data of the last account still here: Retry deletes it, and only then is sign-in offered. */
const signOutUnfinished = (cause: CleanupUnfinished): State => ({ status: "failed", error: describeFailure(cause, "Couldn’t finish signing out.") });

export default function App() {
  useDeviceCheckIn();
  const { maybeVisit, goHome } = useVisit();
  const [state, setState] = useState<State>({ status: "starting" });
  const generation = useRef(0);
  const checking = useRef(false);
  const deliberateSignOut = useRef(false);
  useHoldRestart("signOut", state.status === "signingOut");

  const refresh = useCallback(async (reason: "foreground" | "signedIn" = "foreground") => {
    const foreground = reason === "foreground";
    if ((foreground && checking.current) || deliberateSignOut.current) return;
    checking.current = true;
    const current = ++generation.current;
    // Returning to Jive leaves the open page on screen while its session is checked. A new sign-in may be another
    // account, so it always replaces the page.
    setState((previous) => (foreground && (previous.status === "signedIn" || previous.status === "signedOut") ? previous : { status: "starting" }));
    try {
      const maybeSession = await loadLiveSession(foreground);
      if (current === generation.current) setState(Option.match(maybeSession, { onNone: () => ({ status: "signedOut" }), onSome: signedInTo }));
    } catch (cause) {
      if (current === generation.current) {
        if (isSessionEnded(cause)) setState({ status: "signedOut" });
        else if (cause instanceof CleanupUnfinished) setState(signOutUnfinished(cause));
        else {
          setState((previous) =>
            previous.status === "signedIn"
              ? { ...previous, maybeProblem: Option.some(formatFailure(cause, "Couldn’t verify your session.")) }
              : { status: "failed", error: describeFailure(cause, "Couldn’t load your account.") },
          );
        }
      }
    } finally {
      if (current === generation.current) checking.current = false;
    }
  }, []);

  useEffect(() => {
    const stop = onSessionEnded((maybeUnfinished) => {
      ++generation.current;
      checking.current = false;
      goHome();
      setState(Option.match(maybeUnfinished, { onNone: () => ({ status: "signedOut" }), onSome: signOutUnfinished }));
    });
    let mounted = true;
    // The next launch opens on what the last one saved. The session is then checked as on every return to the app.
    savedSession()
      .catch(() => Option.none<Session>())
      .then((maybeSaved) => {
        if (!mounted) return;
        if (Option.isSome(maybeSaved)) {
          setState((previous) => (previous.status === "starting" ? signedInTo(maybeSaved.value) : previous));
        }
        refresh().catch(ignore);
      })
      .catch(ignore);
    const stopForeground = onForeground(() => {
      refresh().catch(ignore);
    });
    return () => {
      mounted = false;
      stop();
      stopForeground();
    };
  }, [goHome, refresh]);

  const signedIn = useCallback(async () => {
    goHome();
    await refresh("signedIn");
  }, [goHome, refresh]);

  const approved = useCallback(
    (keptSession: boolean) => {
      if (keptSession) goHome();
      else signedIn().catch(ignore);
    },
    [goHome, signedIn],
  );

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
      if (current === generation.current) setState({ status: "signedIn", session, maybeProblem: Option.some(formatFailure(cause, "Couldn’t sign out.")) });
    } finally {
      deliberateSignOut.current = false;
    }
  };

  const maybeOpened = state.status === "signedIn" ? Option.some(state.session) : Option.none();
  const maybeToken = useStableMaybe(Option.map(maybeOpened, ({ token }) => token));
  const account = useLiveQuery(
    api.accounts.me,
    whenSignedIn(maybeToken, (sessionToken) => ({ sessionToken })),
  );
  /** The server's answer, none before there is one. The answer itself is none when the server has no such session. */
  const maybeAnswer = Option.map(dataOf(account), Option.fromNullOr);
  const isRefused = Option.exists(maybeAnswer, Option.isNone);
  useEffect(() => {
    if (!isRefused || Option.isNone(maybeToken)) return;
    const current = generation.current;
    // Once the token is deleted, `onSessionEnded` has said what became of the rest.
    endSession(maybeToken.value).catch((cause: unknown) => {
      if (current === generation.current) setState({ status: "failed", error: describeFailure(cause, "Couldn’t sign out.") });
    });
  }, [maybeToken, isRefused]);
  const maybeSession = pipe(
    maybeOpened,
    Option.filter(() => !isRefused),
    Option.map((opened) => ({ ...opened, account: Option.getOrElse(Option.flatten(maybeAnswer), () => opened.account) })),
  );
  const activity = useCallback(() => {
    if (Option.isSome(maybeToken)) recordSessionActivity(maybeToken.value);
  }, [maybeToken]);
  useEffect(() => {
    if (Platform.OS !== "web" || Option.isNone(maybeToken)) return () => {};
    const record = (event: Event) => {
      if (event.isTrusted) activity();
    };
    window.addEventListener("pointerdown", record, true);
    window.addEventListener("keydown", record, true);
    return () => {
      window.removeEventListener("pointerdown", record, true);
      window.removeEventListener("keydown", record, true);
    };
  }, [activity, maybeToken]);
  const preferences = useAccountPreferences(maybeSession);
  // A session the server no longer has is ended, so nothing is synchronized for it.
  usePasskeyProviderSync(useStableMaybe(Option.map(maybeSession, (session) => session.token)));
  const maybeReview = usePublicReview();
  const home = Option.match(maybeSession, {
    onNone: () =>
      isRefused ? (
        <Waiting />
      ) : (
        <Page>
          <SignInPage onSignedIn={signedIn} />
        </Page>
      ),
    onSome: (session) => (
      <HomePage
        account={session.account}
        onLogOut={() => {
          leave(session).catch(ignore);
        }}
      />
    ),
  });
  const visited = Option.match(maybeVisit, {
    onNone: () => home,
    onSome: (visit) =>
      visit.kind === "approve" ? (
        <ApproveSignInRequestPage key={visit.requestId} visit={visit} maybeSessionToken={maybeToken} onApproved={approved} />
      ) : (
        <AddThisPhonePage key={visit.link.requestId} link={visit.link} onDone={signedIn} />
      ),
  });
  const page = Option.match(maybeReview, { onNone: () => visited, onSome: (review) => <Page>{review}</Page> });

  return (
    <ThemeProvider preferences={preferences}>
      <Screen maybeSessionProblem={state.status === "signedIn" ? state.maybeProblem : Option.none()}>
        {state.status === "starting" || state.status === "signingOut" || !preferences.ready ? (
          <Waiting />
        ) : state.status === "failed" ? (
          <Page>
            <PageContent>
              <ErrorText mt="0">{state.error.whatFailed}</ErrorText>
              <Note>{`${state.error.why} ${state.error.recoveryAction}`}</Note>
              <PageButton
                emphasis="primary"
                onPress={() => {
                  refresh().catch(ignore);
                }}
              >
                Retry
              </PageButton>
            </PageContent>
          </Page>
        ) : (
          <YStack flex={1} {...(Platform.OS === "web" ? {} : { onTouchStart: activity })}>
            <LiveSession.Provider value={maybeToken}>{page}</LiveSession.Provider>
          </YStack>
        )}
      </Screen>
    </ThemeProvider>
  );
}

const Waiting = () => (
  <Page>
    <PageContent>
      <Spinner color="color" />
    </PageContent>
  </Page>
);
