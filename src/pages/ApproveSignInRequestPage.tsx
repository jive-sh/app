import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { createAccount, describeSignInRequest, messageOf, signIn, type SignInRequestId } from "../session";
import { styles } from "./styles";

type State =
  | { readonly status: "starting" }
  | { readonly status: "confirm"; readonly confirmationCode: string }
  | { readonly status: "working"; readonly confirmationCode: string }
  | { readonly status: "approved" }
  | { readonly status: "failed"; readonly message: string };

/**
 * `/login?request=<id>`: a program on this person's machine (a CLI or the Jive daemon) is waiting to be signed
 * in. The page shows the request's confirmation code, which the person compares with the one the program shows,
 * then signs in or creates an account with that request, which approves it; the program then claims a session of
 * its own from the server. A fresh passkey ceremony every time, even if this tab holds a session already.
 */
export function ApproveSignInRequestPage({ requestId }: { readonly requestId: SignInRequestId }) {
  const [state, setState] = useState<State>({ status: "starting" });

  useEffect(() => {
    describeSignInRequest(requestId).then(
      (request) => setState(request === null
        ? { status: "failed", message: "This sign-in link has expired or was already used. Start again from the program that opened it." }
        : request.status === "pending"
          ? { status: "confirm", confirmationCode: request.confirmationCode }
          : { status: "failed", message: "This sign-in request has already been approved." }),
      (cause: unknown) => setState({ status: "failed", message: messageOf(cause) }),
    );
  }, [requestId]);

  const approve = useCallback(async (confirmationCode: string, ceremony: (approving: SignInRequestId) => Promise<void>) => {
    setState({ status: "working", confirmationCode });
    try {
      await ceremony(requestId);
      setState({ status: "approved" });
    } catch (cause) {
      setState({ status: "failed", message: messageOf(cause) });
    }
  }, [requestId]);

  return (
    <View style={styles.container}>
      <Text style={styles.title}>Jive</Text>
      <Text style={styles.subtitle}>Sign in a program on this computer</Text>

      {state.status === "starting" ? <View style={styles.panel}><ActivityIndicator /></View> : null}

      {state.status === "confirm" || state.status === "working" ? (
        <View style={styles.panel}>
          <Text style={styles.note}>The program shows a code. Continue only if it is this one:</Text>
          <Text accessibilityLabel="Confirmation code" style={styles.code}>{state.confirmationCode}</Text>
          {state.status === "working" ? <ActivityIndicator /> : (
            <>
              <Pressable accessibilityRole="button" style={styles.primary} onPress={() => void approve(state.confirmationCode, signIn)}>
                <Text style={styles.primaryLabel}>Sign in</Text>
              </Pressable>
              <Pressable accessibilityRole="button" style={styles.secondary} onPress={() => void approve(state.confirmationCode, createAccount)}>
                <Text style={styles.secondaryLabel}>Create an account</Text>
              </Pressable>
            </>
          )}
        </View>
      ) : null}

      {state.status === "approved" ? (
        <View style={styles.panel}>
          <Text style={styles.handle}>Signed in</Text>
          <Text style={styles.note}>The program on this computer is signed in. You can close this tab.</Text>
        </View>
      ) : null}

      {state.status === "failed" ? <Text style={styles.error}>{state.message}</Text> : null}
    </View>
  );
}
