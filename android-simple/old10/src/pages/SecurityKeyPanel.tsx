import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Platform, Pressable, Text, View } from "react-native";
import { loadSshPublicKey, messageOf } from "../session";
import { useStyles } from "../theme";

type State =
  | { readonly status: "loading" }
  | { readonly status: "shown"; readonly publicKey: string; readonly copied: boolean }
  | { readonly status: "failed"; readonly message: string };

/**
 * "Security key": the account's SSH public key, which the server holds and signs commits and pushes with, shown in
 * full as one OpenSSH line so the person can add it to GitHub. The website copies it with a button; in the app the
 * text is selectable, since copying there would need a native module the installed app lacks.
 */
export function SecurityKeyPanel() {
  const styles = useStyles();
  const [state, setState] = useState<State>({ status: "loading" });

  useEffect(() => {
    loadSshPublicKey().then(
      (publicKey) => setState({ status: "shown", publicKey, copied: false }),
      (cause: unknown) => setState({ status: "failed", message: `Jive could not read your SSH key: ${messageOf(cause)}` }),
    );
  }, []);

  const copy = useCallback(async (publicKey: string) => {
    try {
      await navigator.clipboard.writeText(publicKey);
      setState({ status: "shown", publicKey, copied: true });
    } catch (cause) {
      setState({ status: "failed", message: `Copying failed: ${messageOf(cause)}` });
    }
  }, []);

  return (
    <View style={styles.panel}>
      <Text style={styles.handle}>Security key</Text>
      {state.status === "loading" ? <ActivityIndicator /> : null}
      {state.status === "shown" ? (
        <>
          <Text style={styles.note}>Your SSH public key. Jive signs your commits and pushes with it.</Text>
          <Text accessibilityLabel="SSH public key" selectable style={styles.publicKey}>{state.publicKey}</Text>
          {Platform.OS === "web" ? (
            <Pressable accessibilityRole="button" style={styles.secondary} onPress={() => void copy(state.publicKey)}>
              <Text style={styles.secondaryLabel}>{state.copied ? "Copied" : "Copy"}</Text>
            </Pressable>
          ) : null}
        </>
      ) : null}
      {state.status === "failed" ? <Text style={styles.error}>{state.message}</Text> : null}
    </View>
  );
}
