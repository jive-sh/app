import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Platform, Pressable, Text, View } from "react-native";
import { phoneApproval } from "../phoneApproval";
import { addPasskeyHere, claimPhoneLink, loadAccount, messageOf, storedToken, type PhoneLink } from "../session";
import { useStyles } from "../theme";

type Step = "claim" | "passkey" | "phoneApproval";

type State =
  | { readonly status: "working"; readonly step: Step }
  | { readonly status: "stuck"; readonly step: Step; readonly problem: string }
  | { readonly status: "done"; readonly username: string };

const LABELS: Readonly<Record<Step, string>> = {
  claim: "Signing in",
  passkey: "Creating a passkey on this phone",
  phoneApproval: "Turning on phone approval",
};

/**
 * `/add-phone?request=<id>&claim=<secret>`, opened in the app by scanning the QR code a signed-in computer shows. The
 * steps run on their own, since scanning was the person's yes: claim the session the computer approved, create a
 * passkey here for the account (the platform asks for the screen lock), and turn on phone approval (Android asks
 * to allow notifications). A step that fails stops with a button to retry from it.
 */
export function AddThisPhonePage({ link }: { readonly link: PhoneLink }) {
  const styles = useStyles();
  const [state, setState] = useState<State>({ status: "working", step: "claim" });

  const runFrom = useCallback(async (first: Step) => {
    const steps: ReadonlyArray<Step> = ["claim", "passkey", "phoneApproval"];
    for (const step of steps.slice(steps.indexOf(first))) {
      setState({ status: "working", step });
      try {
        if (step === "claim") await claimPhoneLink(link);
        if (step === "passkey") await addPasskeyHere();
        if (step === "phoneApproval") {
          const token = await storedToken();
          if (token === undefined) throw new Error("Sign in again: this session has ended.");
          await phoneApproval.turnOn(token);
        }
      } catch (cause) {
        setState({ status: "stuck", step, problem: messageOf(cause) });
        return;
      }
    }
    setState({ status: "done", username: (await loadAccount())?.username ?? "your account" });
  }, [link]);

  useEffect(() => {
    if (Platform.OS !== "web") void runFrom("claim");
  }, [runFrom]);

  if (Platform.OS === "web") {
    return (
      <View style={styles.container}>
        <Text style={styles.title}>Jive</Text>
        <Text style={styles.note}>Open this link on your phone, in the Jive app.</Text>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <Text style={styles.title}>Jive</Text>
      <Text style={styles.subtitle}>Add this phone</Text>
      {state.status === "working" ? (
        <View style={styles.panel}>
          <ActivityIndicator />
          <Text style={styles.note}>{LABELS[state.step]}</Text>
        </View>
      ) : null}
      {state.status === "stuck" ? (
        <View style={styles.panel}>
          <Text style={styles.error}>{state.problem}</Text>
          <Pressable accessibilityRole="button" style={styles.primary} onPress={() => void runFrom(state.step)}>
            <Text style={styles.primaryLabel}>Try again</Text>
          </Pressable>
        </View>
      ) : null}
      {state.status === "done" ? (
        <View style={styles.panel}>
          <Text style={styles.handle}>{state.username}</Text>
          <Text style={styles.note}>This phone now approves sign-ins. When a program runs jive login, tap the notification here.</Text>
        </View>
      ) : null}
    </View>
  );
}
