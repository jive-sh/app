import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Platform, Pressable, Text, View } from "react-native";
import { phoneApproval } from "../phoneApproval";
import { createAccount, loadAccount, messageOf, signIn, signOut, type Account } from "../session";
import { AddPhonePanel } from "./AddPhonePanel";
import { AppearancePanel } from "./AppearancePanel";
import { InstallAppPanel } from "./InstallAppPanel";
import { MachinesPanel } from "./MachinesPanel";
import { OrganizationsPanel } from "./OrganizationsPanel";
import { PhoneApprovalPanel } from "./PhoneApprovalPanel";
import { SecurityKeyPanel } from "./SecurityKeyPanel";
import { useStyles } from "../theme";

type State =
  | { readonly status: "starting" }
  | { readonly status: "anonymous" }
  | { readonly status: "working"; readonly label: string }
  | { readonly status: "signed-in"; readonly account: Account }
  | { readonly status: "failed"; readonly message: string };

/**
 * The page at `/`: create an account or sign in. There is no form: creating an account creates a passkey and
 * nothing else, and the handle shown afterwards is derived on the server, so the person only approves a passkey.
 * Reached at `/login` too, the login page: once signed in, `onSignedIn` takes the person home to `/`. Signed in, it
 * also lists the account's machines and the organizations on Jive; signed in or not, it offers the appearance choice.
 */
export function AccountPage({ onSignedIn }: { readonly onSignedIn: () => void }) {
  const styles = useStyles();
  const [state, setState] = useState<State>({ status: "starting" });

  const refresh = useCallback(async () => {
    try {
      const account = await loadAccount();
      setState(account === undefined ? { status: "anonymous" } : { status: "signed-in", account });
    } catch (cause) {
      setState({ status: "failed", message: messageOf(cause) });
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (state.status === "signed-in") onSignedIn();
  }, [state.status, onSignedIn]);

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
          <Text accessibilityLabel="Signed in as" style={styles.handle}>{state.account.username}</Text>
          <Text style={styles.note}>
            {state.account.passkeys.length === 1 ? "1 passkey" : `${state.account.passkeys.length} passkeys`}
          </Text>
          <Pressable accessibilityRole="button" style={styles.secondary} onPress={() => void run("Signing out", signOut)}>
            <Text style={styles.secondaryLabel}>Sign out</Text>
          </Pressable>
        </View>
      ) : null}

      {state.status === "signed-in" ? <SecurityKeyPanel /> : null}

      {state.status === "signed-in" ? <MachinesPanel /> : null}

      {state.status === "signed-in" ? <OrganizationsPanel /> : null}

      {state.status === "signed-in" ? (phoneApproval.supported ? <PhoneApprovalPanel /> : <AddPhonePanel />) : null}

      {state.status === "anonymous" || state.status === "failed" ? (
        <View style={styles.panel}>
          <Pressable accessibilityRole="button" style={styles.primary} onPress={() => void run("Creating your passkey", () => createAccount())}>
            <Text style={styles.primaryLabel}>Create an account</Text>
          </Pressable>
          <Pressable accessibilityRole="button" style={styles.secondary} onPress={() => void run("Waiting for your passkey", () => signIn())}>
            <Text style={styles.secondaryLabel}>Sign in</Text>
          </Pressable>
          <Text style={styles.note}>No password. Your passkey is the account.</Text>
        </View>
      ) : null}

      {state.status === "failed" ? <Text style={styles.error}>{state.message}</Text> : null}

      <AppearancePanel />

      {Platform.OS === "web" ? <InstallAppPanel /> : null}
    </View>
  );
}
