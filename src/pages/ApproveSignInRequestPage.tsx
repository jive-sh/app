import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { createAccount, describeSignInRequest, messageOf, signIn, type SignInRequestId } from "../session";
import type { ApprovalVisit } from "../signInRequestLink/interface";
import { styles } from "./styles";

type State =
  | { readonly status: "starting" }
  /** `problem` is why the last passkey attempt failed; the buttons stay, so the person can try again. */
  | { readonly status: "ready"; readonly problem?: string }
  | { readonly status: "working" }
  | { readonly status: "approved" }
  | { readonly status: "failed"; readonly message: string };

/**
 * `/login?request=<id>`: a program on this person's machine (a CLI or the Jive daemon) is waiting to be signed
 * in. The person signs in or creates an account with that request, which approves it; the program then claims a
 * session of its own from the server. No code to compare (Alex, 2026-11-01: "a human just signs in with the passkey.
 * none of this code bullshit"). A fresh passkey ceremony every time, even if this tab holds a session already.
 *
 * Opened from the app's sign-in notification, the page asks for the passkey at once: the tap was the person's yes,
 * and the passkey prompt is the only step left (Jive's one consent tap). If the platform refuses a prompt nobody
 * pressed a button for, the Sign in button is there as from a link.
 */
export function ApproveSignInRequestPage({ visit }: { readonly visit: ApprovalVisit }) {
  const { requestId, openedFrom } = visit;
  const [state, setState] = useState<State>({ status: "starting" });

  useEffect(() => {
    describeSignInRequest(requestId).then(
      (request) => setState(request === null
        ? { status: "failed", message: "This sign-in link has expired or was already used. Start again from the program that opened it." }
        : request.status === "pending"
          ? { status: "ready" }
          : { status: "failed", message: "This sign-in request has already been approved." }),
      (cause: unknown) => setState({ status: "failed", message: messageOf(cause) }),
    );
  }, [requestId]);

  const approve = useCallback(async (ceremony: (approving: SignInRequestId) => Promise<void>) => {
    setState({ status: "working" });
    try {
      await ceremony(requestId);
      setState({ status: "approved" });
    } catch (cause) {
      setState({ status: "ready", problem: messageOf(cause) });
    }
  }, [requestId]);

  const [autoStarted, setAutoStarted] = useState(false);
  useEffect(() => {
    if (openedFrom !== "notification" || state.status !== "ready" || autoStarted) return;
    setAutoStarted(true);
    void approve(signIn);
  }, [openedFrom, state.status, autoStarted, approve]);

  return (
    <View style={styles.container}>
      <Text style={styles.title}>Jive</Text>
      <Text style={styles.subtitle}>A program asks to sign in to your Jive account</Text>

      {state.status === "starting" ? <View style={styles.panel}><ActivityIndicator /></View> : null}

      {state.status === "ready" || state.status === "working" ? (
        <View style={styles.panel}>
          {state.status === "working" ? <ActivityIndicator /> : (
            <>
              <Pressable accessibilityRole="button" style={styles.primary} onPress={() => void approve(signIn)}>
                <Text style={styles.primaryLabel}>Sign in</Text>
              </Pressable>
              <Pressable accessibilityRole="button" style={styles.secondary} onPress={() => void approve(createAccount)}>
                <Text style={styles.secondaryLabel}>Create an account</Text>
              </Pressable>
            </>
          )}
        </View>
      ) : null}

      {state.status === "approved" ? (
        <View style={styles.panel}>
          <Text style={styles.handle}>Signed in</Text>
          <Text style={styles.note}>The program is signed in. You can close this.</Text>
        </View>
      ) : null}

      {state.status === "ready" && state.problem !== undefined ? <Text style={styles.error}>{state.problem}</Text> : null}
      {state.status === "failed" ? <Text style={styles.error}>{state.message}</Text> : null}
    </View>
  );
}
