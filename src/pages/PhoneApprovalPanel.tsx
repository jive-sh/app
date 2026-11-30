import { useCallback, useEffect, useState } from "react";
import { Spinner } from "../theme/tamagui";
import { useHoldRestart } from "../appUpdate";
import { phoneApproval } from "../phoneApproval";
import { messageOf, storedToken } from "../session";
import { ActionButton, ErrorText, Heading, Note, Panel } from "../theme/components";

type State =
  | { readonly status: "checking" }
  | { readonly status: "off" | "on"; readonly problem?: string }
  | { readonly status: "working" };

/**
 * Turns phone approval on or off for this phone: on, every program sign-in request for the account arrives here as
 * a notification, and tapping it asks for this phone's passkey. Rendered only where `phoneApproval.supported`.
 */
export function PhoneApprovalPanel() {
  const [state, setState] = useState<State>({ status: "checking" });
  useHoldRestart(state.status === "working");

  const withToken = useCallback(async <A,>(use: (sessionToken: string) => Promise<A>): Promise<A> => {
    const token = await storedToken();
    if (token === undefined) throw new Error("Sign in again: this session has ended.");
    return await use(token);
  }, []);

  useEffect(() => {
    withToken(phoneApproval.isOn).then(
      (on) => setState({ status: on ? "on" : "off" }),
      (cause: unknown) => setState({ status: "off", problem: messageOf(cause) }),
    );
  }, [withToken]);

  const change = useCallback(async (turnOn: boolean) => {
    setState({ status: "working" });
    try {
      await withToken(turnOn ? phoneApproval.turnOn : phoneApproval.turnOff);
      setState({ status: turnOn ? "on" : "off" });
    } catch (cause) {
      setState({ status: turnOn ? "off" : "on", problem: messageOf(cause) });
    }
  }, [withToken]);

  return (
    <Panel>
      <Heading>Phone approval</Heading>
      {state.status === "checking" || state.status === "working" ? <Spinner color="color" /> : (
        <>
          <Note>
            {state.status === "on"
              ? "On: a program's sign-in comes to this phone. Tap the notification and use your passkey."
              : "Approve program sign-ins (jive login) from this phone with your passkey."}
          </Note>
          <ActionButton emphasis={state.status === "on" ? "secondary" : "primary"} onPress={() => void change(state.status === "off")}>
            {state.status === "on" ? "Turn off" : "Turn on phone approval"}
          </ActionButton>
          {state.problem !== undefined ? <ErrorText>{state.problem}</ErrorText> : null}
        </>
      )}
    </Panel>
  );
}
