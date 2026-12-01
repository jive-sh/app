import { useCallback, useEffect, useState } from "react";
import { useHoldRestart } from "../appUpdate";
import { phoneApproval } from "../phoneApproval";
import { failureOf, problemOf, Problem, SIGNED_OUT } from "../problem";
import { storedToken, turnOffRemoteApproval } from "../session";
import { ErrorText } from "../theme/components";
import { Setting, Switch } from "../theme/rows";
import { Spinner } from "../theme/tamagui";

type State =
  | { readonly status: "working" }
  | { readonly status: "known"; readonly on: boolean; readonly problem?: string | undefined };

async function withToken<A>(use: (sessionToken: string) => Promise<A>): Promise<A> {
  const token = await storedToken();
  if (token === undefined) throw new Problem(SIGNED_OUT);
  return await use(token);
}

/**
 * "Remote approval" of this phone: on, every program's sign-in request for the account arrives here as a notification,
 * and tapping it asks for this phone's passkey. `registered` is what the server's device list says; a phone the person
 * stopped allowing to notify is off whatever the list says. Drawn only where `phoneApproval.supported`.
 */
export function RemoteApprovalSetting({ deviceId, registered }: { readonly deviceId: string; readonly registered: boolean }) {
  const [state, setState] = useState<State>({ status: "working" });
  useHoldRestart(state.status === "working");

  useEffect(() => {
    let current = true;
    phoneApproval.mayNotify().then(
      (may) => { if (current) setState({ status: "known", on: registered && may }); },
      (cause: unknown) => { if (current) setState({ status: "known", on: false, problem: failureOf(cause) }); },
    );
    return () => { current = false; };
  }, [registered]);

  const change = useCallback(async (on: boolean) => {
    setState({ status: "working" });
    try {
      await (on ? withToken(phoneApproval.turnOn) : turnOffRemoteApproval(deviceId));
      setState({ status: "known", on });
    } catch (cause) {
      setState({ status: "known", on: !on, problem: problemOf(cause) });
    }
  }, [deviceId]);

  return (
    <>
      <Setting name="Remote approval">
        {state.status === "known" ? <Switch name="Remote approval" on={state.on} onPress={() => void change(!state.on)} /> : <Spinner color="color" />}
      </Setting>
      {state.status === "known" && state.problem !== undefined ? <ErrorText mt="0" text="left">{state.problem}</ErrorText> : null}
    </>
  );
}
