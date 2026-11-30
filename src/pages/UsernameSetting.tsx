import { useState } from "react";
import { useHoldRestart } from "../appUpdate";
import { messageOf, setUsername, type Account } from "../session";
import { ErrorText, Text, TextField } from "../theme/components";
import { RowAction, RowActions, Setting } from "../theme/rows";
import { Spinner } from "../theme/tamagui";

type State =
  | { readonly status: "shown"; readonly username: string }
  | { readonly status: "editing"; readonly username: string; readonly typed: string; readonly problem?: string }
  | { readonly status: "saving"; readonly username: string };

/** "Username": what the account is shown as. The server's refusals are shown as it words them. */
export function UsernameSetting({ account }: { readonly account: Account }) {
  const [state, setState] = useState<State>({ status: "shown", username: account.username });
  useHoldRestart(state.status !== "shown");

  const save = async (typed: string) => {
    setState({ status: "saving", username: state.username });
    try {
      setState({ status: "shown", username: await setUsername(typed) });
    } catch (cause) {
      setState({ status: "editing", username: state.username, typed, problem: messageOf(cause) });
    }
  };

  return (
    <>
      <Setting name="Username"><Text aria-label="Username" fontSize={15}>{state.username}</Text></Setting>
      {state.status === "shown" ? (
        <RowActions><RowAction label="Change username" onPress={() => setState({ status: "editing", username: state.username, typed: state.username })}>Change</RowAction></RowActions>
      ) : null}
      {state.status === "saving" ? <Spinner color="color" self="flex-start" /> : null}
      {state.status === "editing" ? (
        <>
          <TextField aria-label="New username" value={state.typed} onChangeText={(typed: string) => setState({ status: "editing", username: state.username, typed })} autoCapitalize="none" maxLength={40} />
          {state.problem !== undefined ? <ErrorText mt="0" text="left">{state.problem}</ErrorText> : null}
          <RowActions>
            <RowAction onPress={() => void save(state.typed)}>Save</RowAction>
            <RowAction onPress={() => setState({ status: "shown", username: state.username })}>Cancel</RowAction>
          </RowActions>
        </>
      ) : null}
    </>
  );
}
