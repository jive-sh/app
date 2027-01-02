import { api } from "@jive-sh/server-client";
import { Option } from "effect";
import { ignore } from "../ignore";
import { dataOf, useLiveQuery } from "../liveQueries";
import { useCallback, useEffect, useState } from "react";
import { Spinner } from "../theme/tamagui";
import { formatProblem, userError } from "../problem";
import { openPhoneLink, type PhoneLink } from "../session";
import { phoneLinkUrl } from "../signInRequestLink/parse";
import { ErrorText, Note, PageButton, Panel } from "../theme/components";
import { drawSome } from "../theme/drawSome";
import { QrCode } from "./QrCode";

type State =
  | { readonly status: "idle"; readonly maybeProblem: Option.Option<string> }
  | { readonly status: "working" }
  | { readonly status: "showing"; readonly link: PhoneLink; readonly expiresAt: number }
  | { readonly status: "added" };

/**
 * "Add a phone", on the website: for a phone whose platform does not sync this account's passkey. This computer's
 * passkey approves a sign-in request and the page shows its link as a QR code; scanning it opens the Jive app,
 * which claims the session, makes a passkey of its own and turns on phone approval (`AddThisPhonePage`).
 */
export function AddPhonePanel() {
  const [state, setState] = useState<State>({ status: "idle", maybeProblem: Option.none() });

  const start = useCallback(async () => {
    setState({ status: "working" });
    try {
      const { expiresAt, ...link } = await openPhoneLink();
      setState({ status: "showing", link, expiresAt });
    } catch (cause) {
      setState({ status: "idle", maybeProblem: formatProblem(cause, "Couldn’t create a phone link.") });
    }
  }, []);

  const request = useLiveQuery(api.signInRequests.describe, state.status === "showing" ? { requestId: state.link.requestId } : "skip", { cache: false });
  /** The server forgets a request once a phone has claimed it. */
  const claimed = Option.exists(dataOf(request), (answer) => Option.isNone(Option.fromNullOr(answer)));
  useEffect(() => {
    if (state.status !== "showing") return () => {};
    if (claimed && Date.now() < state.expiresAt) {
      setState({ status: "added" });
      return () => {};
    }
    const timer = setTimeout(
      () =>
        setState({
          status: "idle",
          maybeProblem: Option.some(
            userError("That phone link expired.", "Phone links stay valid for 10 minutes.", "Select Add a phone to generate a new QR code."),
          ),
        }),
      Math.max(0, state.expiresAt - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [state, claimed]);

  return (
    <Panel>
      {state.status === "idle" && (
        <>
          <PageButton
            emphasis="secondary"
            onPress={() => {
              start().catch(ignore);
            }}
          >
            Add a phone
          </PageButton>
          {drawSome(state.maybeProblem, (problem) => (
            <ErrorText>{problem}</ErrorText>
          ))}
        </>
      )}
      {state.status === "working" && <Spinner color="color" />}
      {state.status === "showing" && (
        <>
          <QrCode text={phoneLinkUrl(window.location.origin, state.link)} label="QR code that signs in the Jive app on your phone" />
          <Note>Expires {new Date(state.expiresAt).toLocaleString("en-US", { hour: "numeric", minute: "2-digit" })}</Note>
        </>
      )}
      {state.status === "added" && <Note>✓ Phone signed in</Note>}
    </Panel>
  );
}
