import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { createAccount, describeSignInRequest, messageOf, signIn, type SignInRequestApproval } from "../session";
import { trustOfferOf } from "../signInRequest/approval";
import type { ApprovalVisit } from "../signInRequestLink/interface";
import { SignInRequestDetails, type SignInRequestShown } from "./SignInRequestDetails";
import { useStyles } from "../theme";
import { TrustThisMachine, type TrustChoice } from "./TrustThisMachine";

type State =
  | { readonly status: "starting" }
  /** `problem` is why the last passkey attempt failed; the buttons stay, so the person can try again. */
  | { readonly status: "ready"; readonly request: SignInRequestShown; readonly problem?: string }
  | { readonly status: "working"; readonly request: SignInRequestShown }
  | { readonly status: "failed"; readonly message: string };

/**
 * `/login?request=<id>`: a program on this person's machine (a CLI or the Jive daemon) is waiting to be signed
 * in. The page shows which programs ask, from which machine, whether the account trusts it and the address the request
 * came from (`SignInRequestDetails`), and offers "Trust this machine" for a machine the account doesn't trust yet. The
 * person signs in or creates an account with that request, which approves it (and trusts the machine, if ticked); the
 * program then claims a session of its own from the server, and this page goes home, signed in with the session the
 * ceremony opened. No code to compare (Alex, 2026-11-01: "a human just signs in with the passkey. none of this code
 * bullshit"). A fresh passkey ceremony every time, even if this tab holds a session already, and whatever the trust.
 *
 * Opened from the app's sign-in notification, the page asks for the passkey at once: the tap was the person's yes,
 * and the passkey prompt is the only step left (Jive's one consent tap). The notification itself names the programs,
 * the machine, its trust and the address. That approval leaves the machine's trust as it was; cancelling the prompt
 * leaves the page, with Trust this machine, for a second try. If the platform refuses a prompt nobody pressed a button
 * for, the Sign in button is there as from a link.
 */
export function ApproveSignInRequestPage({ visit, onApproved }: { readonly visit: ApprovalVisit; readonly onApproved: () => void }) {
  const styles = useStyles();
  const { requestId, openedFrom } = visit;
  const [state, setState] = useState<State>({ status: "starting" });
  const [trustChoice, setTrustChoice] = useState<TrustChoice>({ trusted: false, machineName: "" });

  useEffect(() => {
    describeSignInRequest(requestId).then(
      (request) => {
        if (request === null) {
          setState({ status: "failed", message: "This sign-in link has expired or was already used. Start again from the program that opened it." });
        } else if (request.status !== "pending") {
          setState({ status: "failed", message: "This sign-in request has already been approved." });
        } else {
          setTrustChoice({ trusted: false, machineName: request.machine === undefined ? "" : request.machine.name });
          setState({ status: "ready", request });
        }
      },
      (cause: unknown) => setState({ status: "failed", message: messageOf(cause) }),
    );
  }, [requestId]);

  const approve = useCallback(async (input: { readonly request: SignInRequestShown; readonly ceremony: (approval: SignInRequestApproval) => Promise<void>; readonly approval: SignInRequestApproval }) => {
    setState({ status: "working", request: input.request });
    try {
      await input.ceremony(input.approval);
    } catch (cause) {
      setState({ status: "ready", request: input.request, problem: messageOf(cause) });
      return;
    }
    onApproved();
  }, [onApproved]);

  const [autoStarted, setAutoStarted] = useState(false);
  useEffect(() => {
    if (openedFrom !== "notification" || state.status !== "ready" || autoStarted) return;
    setAutoStarted(true);
    void approve({ request: state.request, ceremony: signIn, approval: { requestId } });
  }, [openedFrom, state, autoStarted, approve, requestId]);

  const shownRequest = state.status === "ready" || state.status === "working" ? state.request : undefined;
  const trustOffer = shownRequest === undefined ? undefined : trustOfferOf(shownRequest.machine);
  const approvalChosen: SignInRequestApproval = trustOffer !== undefined && trustChoice.trusted
    ? { requestId, trustedMachineName: trustChoice.machineName }
    : { requestId };

  return (
    <View style={styles.container}>
      <Text style={styles.title}>Jive</Text>
      <Text style={styles.subtitle}>A program asks to sign in to your Jive account</Text>

      {state.status === "starting" ? <View style={styles.panel}><ActivityIndicator /></View> : null}

      {shownRequest !== undefined ? (
        <View style={styles.panel}>
          <SignInRequestDetails request={shownRequest} />
          {trustOffer !== undefined ? <TrustThisMachine choice={trustChoice} onChange={setTrustChoice} /> : null}
          {state.status === "working" ? <ActivityIndicator /> : (
            <>
              <Pressable accessibilityRole="button" style={styles.primary} onPress={() => void approve({ request: shownRequest, ceremony: signIn, approval: approvalChosen })}>
                <Text style={styles.primaryLabel}>Sign in</Text>
              </Pressable>
              <Pressable accessibilityRole="button" style={styles.secondary} onPress={() => void approve({ request: shownRequest, ceremony: createAccount, approval: approvalChosen })}>
                <Text style={styles.secondaryLabel}>Create an account</Text>
              </Pressable>
            </>
          )}
        </View>
      ) : null}

      {state.status === "ready" && state.problem !== undefined ? <Text style={styles.error}>{state.problem}</Text> : null}
      {state.status === "failed" ? <Text style={styles.error}>{state.message}</Text> : null}
    </View>
  );
}
