import { useCallback, useEffect, useState } from "react";
import { useHoldRestart } from "../appUpdate";
import { phoneApproval } from "../phoneApproval";
import { messageOf, storedToken } from "../session";
import { ErrorText } from "../theme/components";
import { Setting, Switch } from "../theme/rows";
import { Spinner } from "../theme/tamagui";

type State =
  | { readonly status: "checking" }
  | { readonly status: "working" }
  | { readonly status: "known"; readonly on: boolean; readonly problem?: string };

async function withToken<A>(use: (sessionToken: string) => Promise<A>): Promise<A> {
  const token = await storedToken();
  if (token === undefined) throw new Error("Sign in again: this session has ended.");
  return await use(token);
}

/**
 * "Remote approval" of this device: on, every program's sign-in request for the account arrives here as a notification,
 * and tapping it asks for this device's passkey. Drawn only where `phoneApproval.supported`.
 */
export function RemoteApprovalSetting() {
  const [state, setState] = useState<State>({ status: "checking" });
  useHoldRestart(state.status === "working");

  useEffect(() => {
    withToken(phoneApproval.isOn).then(
      (on) => setState({ status: "known", on }),
      (cause: unknown) => setState({ status: "known", on: false, problem: messageOf(cause) }),
    );
  }, []);

  const change = useCallback(async (on: boolean) => {
    setState({ status: "working" });
    try {
      await withToken(on ? phoneApproval.turnOn : phoneApproval.turnOff);
      setState({ status: "known", on });
    } catch (cause) {
      setState({ status: "known", on: !on, problem: messageOf(cause) });
    }
  }, []);

  return (
    <>
      <Setting name="Remote approval">
        {state.status === "known" ? <Switch name="Remote approval" on={state.on} onPress={() => void change(!state.on)} /> : <Spinner color="color" />}
      </Setting>
      {state.status === "known" && state.problem !== undefined ? <ErrorText mt="0" text="left">{state.problem}</ErrorText> : null}
    </>
  );
}
