import { useCallback, useEffect, useState } from "react";
import { Spinner } from "../theme/tamagui";
import { problemOf } from "../problem";
import { openPhoneLink, phoneLinkClaimed, type PhoneLink } from "../session";
import { phoneLinkUrl } from "../signInRequestLink/parse";
import { ActionButton, ErrorText, Note, Panel } from "../theme/components";
import { QrCode } from "./QrCode";

type State =
  | { readonly status: "idle"; readonly problem?: string | undefined }
  | { readonly status: "working" }
  | { readonly status: "showing"; readonly link: PhoneLink; readonly expiresAt: number }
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
      setState({ status: "showing", link, expiresAt });
    } catch (cause) {
      setState({ status: "idle", problem: problemOf(cause) });
    }
  }, []);

  useEffect(() => {
    if (state.status !== "showing") return;
    const timer = setInterval(() => {
      if (Date.now() >= state.expiresAt) {
        setState({ status: "idle", problem: "Expired" });
        return;
      }
      phoneLinkClaimed(state.link).then((claimed) => { if (claimed) setState({ status: "added" }); }, () => undefined);
    }, CLAIM_POLL_MS);
    return () => clearInterval(timer);
  }, [state]);

  return (
    <Panel>
      {state.status === "idle" ? (
        <>
          <ActionButton emphasis="secondary" onPress={() => void start()}>Add a phone</ActionButton>
          {state.problem !== undefined ? <ErrorText>{state.problem}</ErrorText> : null}
        </>
      ) : null}
      {state.status === "working" ? <Spinner color="color" /> : null}
      {state.status === "showing" ? (
        <>
          <QrCode text={phoneLinkUrl(window.location.origin, state.link)} label="QR code that signs in the Jive app on your phone" />
          <Note>Expires {new Date(state.expiresAt).toLocaleString("en-US", { hour: "numeric", minute: "2-digit" })}</Note>
        </>
      ) : null}
      {state.status === "added" ? <Note>✓ Phone signed in</Note> : null}
    </Panel>
  );
}
