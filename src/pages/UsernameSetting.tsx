import { Option } from "effect";
import { useState } from "react";
import { useHoldRestart } from "../appUpdate";
import { ignore } from "../ignore";
import { formatProblem } from "../problem";
import { setUsername, type Account } from "../session";
import { Text, TextField } from "../theme/components";
import { RowProblem } from "../theme/drawSome";
import { RowAction, RowActions, Setting } from "../theme/rows";
import { Spinner } from "../theme/tamagui";

type State =
  | { readonly status: "shown" }
  | { readonly status: "editing"; readonly typed: string; readonly maybeProblem: Option.Option<string> }
  | { readonly status: "saving" };

/** "Username": what the account is shown as. */
export function UsernameSetting({ account }: { readonly account: Account }) {
  const [state, setState] = useState<State>({ status: "shown" });
  useHoldRestart("form", state.status !== "shown");
  const edit = (typed: string) => setState({ status: "editing", typed, maybeProblem: Option.none() });

  const save = async (typed: string) => {
    setState({ status: "saving" });
    try {
      await setUsername(typed);
      setState({ status: "shown" });
    } catch (cause) {
      setState({ status: "editing", typed, maybeProblem: formatProblem(cause, "Couldn’t save your username.") });
    }
  };

  return (
    <>
      <Setting name="Username">
        <Text aria-label="Username" fontSize={15}>
          {account.username}
        </Text>
      </Setting>
      {state.status === "shown" && (
        <RowActions>
          <RowAction aria-label="Change username" onPress={() => edit(account.username)}>
            Change
          </RowAction>
        </RowActions>
      )}
      {state.status === "saving" && <Spinner color="color" self="flex-start" />}
      {state.status === "editing" && (
        <>
          <TextField aria-label="New username" value={state.typed} onChangeText={edit} autoCapitalize="none" maxLength={40} />
          <RowProblem maybeProblem={state.maybeProblem} />
          <RowActions>
            <RowAction
              onPress={() => {
                save(state.typed).catch(ignore);
              }}
            >
              Save
            </RowAction>
            <RowAction onPress={() => setState({ status: "shown" })}>Cancel</RowAction>
          </RowActions>
        </>
      )}
    </>
  );
}
