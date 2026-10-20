import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import {
  createAccount,
  forget,
  loadAccount,
  signIn,
  storedToken,
  type Account,
  type Passkey,
} from "./session";

/**
 * The page at `/`: create an account, or sign in. Pages are react-native components, rendered on the web by
 * react-native-web.
 *
 * There is no sign-up form. Creating an account creates a passkey and nothing else, and the handle shown
 * afterwards was derived from the account id the server generated — so the only thing a person does here is
 * approve a passkey.
 */
export default function Page() {
  const [state, setState] = useState<State>({ status: "starting" });

  const refresh = useCallback(async () => {
    if (storedToken() === undefined) {
      setState({ status: "anonymous" });
      return;
    }
    try {
      const { account, passkeys } = await loadAccount();
      setState({ status: "signed-in", account, passkeys });
    } catch {
      // An expired or revoked token is indistinguishable from a wrong one, by design. Either way the only
      // thing to do is forget it and offer to sign in again.
      forget();
      setState({ status: "anonymous" });
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const run = useCallback(async (label: string, action: () => Promise<unknown>) => {
    setState({ status: "working", label });
    try {
      await action();
      await refresh();
    } catch (cause) {
      setState({ status: "failed", message: messageOf(cause) });
    }
  }, [refresh]);

  return (
    <View style={styles.container}>
      <Text style={styles.title}>Jive</Text>
      <Text style={styles.subtitle}>Connect your integrations and ship.</Text>

      {state.status === "starting" || state.status === "working" ? (
        <View style={styles.panel}>
          <ActivityIndicator />
          <Text style={styles.note}>{state.status === "working" ? state.label : "Checking your session"}</Text>
        </View>
      ) : null}

      {state.status === "signed-in" ? (
        <View style={styles.panel}>
          <Text style={styles.handle}>{state.account.username}</Text>
          <Text style={styles.note}>
            {state.passkeys.length === 1 ? "1 passkey" : `${state.passkeys.length} passkeys`}
          </Text>
          <Pressable
            accessibilityRole="button"
            style={styles.secondary}
            onPress={() => {
              forget();
              setState({ status: "anonymous" });
            }}
          >
            <Text style={styles.secondaryLabel}>Sign out</Text>
          </Pressable>
        </View>
      ) : null}

      {state.status === "anonymous" || state.status === "failed" ? (
        <View style={styles.panel}>
          <Pressable
            accessibilityRole="button"
            style={styles.primary}
            onPress={() => void run("Creating your passkey", createAccount)}
          >
            <Text style={styles.primaryLabel}>Create an account</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            style={styles.secondary}
            onPress={() => void run("Waiting for your passkey", signIn)}
          >
            <Text style={styles.secondaryLabel}>Sign in</Text>
          </Pressable>
          <Text style={styles.note}>No password. Your passkey is the account.</Text>
        </View>
      ) : null}

      {state.status === "failed" ? <Text style={styles.error}>{state.message}</Text> : null}
    </View>
  );
}

type State =
  | { readonly status: "starting" }
  | { readonly status: "anonymous" }
  | { readonly status: "working"; readonly label: string }
  | { readonly status: "signed-in"; readonly account: Account; readonly passkeys: ReadonlyArray<Passkey> }
  | { readonly status: "failed"; readonly message: string };

/**
 * A cancelled or unsupported ceremony throws a DOMException from the browser rather than an API error, and
 * its default text ("The operation either timed out or was not allowed") reads as a fault. It is usually a
 * person closing the prompt, so it is reported as that.
 */
const messageOf = (cause: unknown): string => {
  if (cause instanceof Error && (cause.name === "NotAllowedError" || cause.name === "AbortError")) {
    return "That was cancelled. Try again when you are ready.";
  }
  return cause instanceof Error ? cause.message : String(cause);
};

const styles = StyleSheet.create({
  container: { alignItems: "center", flex: 1, gap: 8, justifyContent: "center", padding: 24 },
  title: { fontSize: 32, fontWeight: "600" },
  subtitle: { fontSize: 16, opacity: 0.7 },
  panel: { alignItems: "center", gap: 12, marginTop: 24, minWidth: 260 },
  handle: { fontSize: 24, fontWeight: "500" },
  note: { fontSize: 14, opacity: 0.6, textAlign: "center" },
  primary: { backgroundColor: "#111", borderRadius: 8, paddingHorizontal: 20, paddingVertical: 12 },
  primaryLabel: { color: "#fff", fontSize: 16, fontWeight: "500" },
  secondary: { borderColor: "#ccc", borderRadius: 8, borderWidth: 1, paddingHorizontal: 20, paddingVertical: 12 },
  secondaryLabel: { fontSize: 16 },
  error: { color: "#b00", fontSize: 14, marginTop: 16, maxWidth: 360, textAlign: "center" },
});
