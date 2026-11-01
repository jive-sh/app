import QRCode from "qrcode";
import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Image, Pressable, Text, View } from "react-native";
import { messageOf, openPhoneLink, phoneLinkClaimed, type PhoneLink } from "../session";
import { phoneLinkUrl } from "../signInRequestLink/parse";
import { styles } from "./styles";

type State =
  | { readonly status: "idle"; readonly problem?: string }
  | { readonly status: "working" }
  | { readonly status: "showing"; readonly link: PhoneLink; readonly qrCode: string; readonly expiresAt: number }
  | { readonly status: "added" };

const CLAIM_POLL_MS = 2000;

/**
 * "Add a phone", on the website: for a phone whose platform does not sync this account's passkey. This computer's
 * passkey approves a sign-in request and the page shows its link as a QR code; scanning it opens the Jive app,
 * which claims the session, makes a passkey of its own and turns on phone approval (`AddThisPhonePage`).
 */
export function AddPhonePanel() {
  const [state, setState] = useState<State>({ status: "idle" });

  const start = useCallback(async () => {
    setState({ status: "working" });
    try {
      const { expiresAt, ...link } = await openPhoneLink();
      const svg = await QRCode.toString(phoneLinkUrl(window.location.origin, link), { type: "svg", margin: 1 });
      setState({ status: "showing", link, expiresAt, qrCode: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}` });
    } catch (cause) {
      setState({ status: "idle", problem: messageOf(cause) });
    }
  }, []);

  useEffect(() => {
    if (state.status !== "showing") return;
    const timer = setInterval(() => {
      if (Date.now() >= state.expiresAt) {
        setState({ status: "idle", problem: "That code expired. Show a new one." });
        return;
      }
      phoneLinkClaimed(state.link).then((claimed) => { if (claimed) setState({ status: "added" }); }, () => undefined);
    }, CLAIM_POLL_MS);
    return () => clearInterval(timer);
  }, [state]);

  return (
    <View style={styles.panel}>
      {state.status === "idle" ? (
        <>
          <Pressable accessibilityRole="button" style={styles.secondary} onPress={() => void start()}>
            <Text style={styles.secondaryLabel}>Add a phone</Text>
          </Pressable>
          <Text style={styles.note}>Approve sign-ins from your phone with the Jive app.</Text>
          {state.problem !== undefined ? <Text style={styles.error}>{state.problem}</Text> : null}
        </>
      ) : null}
      {state.status === "working" ? <ActivityIndicator /> : null}
      {state.status === "showing" ? (
        <>
          <Image accessibilityLabel="QR code for the Jive app" source={{ uri: state.qrCode }} style={{ width: 220, height: 220 }} />
          <Text style={styles.note}>Scan this with your phone's camera. The Jive app opens and signs in. It works once, for ten minutes.</Text>
        </>
      ) : null}
      {state.status === "added" ? <Text style={styles.note}>Your phone is signed in. Finish on the phone.</Text> : null}
    </View>
  );
}
