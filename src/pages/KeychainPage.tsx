import { api } from "@jive-sh/server-client";
import { useState } from "react";
import { useLiveQuery, useLiveSession } from "../liveQueries";
import { useHoldRestart } from "../appUpdate";
import { addPasskey, askToRemovePasskey, removePasskey, renamePasskey, type PasskeyRemoval } from "../session";
import { failureOf, problemOf } from "../problem";
import { ActionButton, ErrorText, TextField } from "../theme/components";
import { Dim, PageColumn, Row, RowAction, RowActions, RowLabel, RowName } from "../theme/rows";
import { Spinner, YStack } from "../theme/tamagui";
import { passkeyText } from "./deviceTexts";

type Interaction = {
  readonly editing?: { readonly passkeyId: string; readonly name: string };
  /** A passkey about to be removed, and what that signs out. */
  readonly removing?: PasskeyRemoval;
  readonly problem?: string | undefined;
};

/**
 * Keychain lists the account's passkeys. Adding a passkey requires an existing one.
 * Before removal, the person sees which sessions will end and confirms with another passkey.
 */
export function KeychainPage() {
  const token = useLiveSession();
  const query = useLiveQuery(api.keychain.list, token === undefined ? "skip" : { sessionToken: token });
  const [state, setState] = useState<Interaction>({});
  const [working, setWorking] = useState(false);
  useHoldRestart(working || state.editing !== undefined || state.removing !== undefined);

  if (query.status === "pending") return <PageColumn><Row items="center" borderBottomWidth={0}><Spinner color="color" /></Row></PageColumn>;
  if (query.status === "error") return <PageColumn><Row><ErrorText mt="0">{failureOf(query.error)}</ErrorText></Row></PageColumn>;
  const { passkeys } = query.data;
  const { editing, removing, ...rest } = state;

  const change = async (previous: Interaction, action: () => Promise<void>) => {
    const { problem: _, ...before } = previous;
    setState(before);
    setWorking(true);
    try {
      await action();
      setState({});
    } catch (cause) {
      setState({ ...before, problem: problemOf(cause) });
    } finally {
      setWorking(false);
    }
  };

  const ask = async (passkeyId: string) => {
    setWorking(true);
    try {
      setState({ removing: await askToRemovePasskey(passkeyId) });
    } catch (cause) {
      setState({ problem: problemOf(cause) });
    } finally {
      setWorking(false);
    }
  };
  return (
    <PageColumn>
      <RowLabel>Passkeys</RowLabel>
      {passkeys.map((passkey) => {
        const name = passkey.name ?? "Passkey";
        const typing = editing?.passkeyId === passkey.passkeyId ? editing : undefined;
        return (
          <Row key={passkey.passkeyId} role="group" aria-label={`Passkey ${name}`}>
            <RowName>{name}</RowName>
            <Dim>{passkeyText({ passkey, now: Date.now() })}</Dim>
            {removing?.passkeyId === passkey.passkeyId ? (
              <>
                {removing.endsSessions.length === 0 ? null : <Dim>Signs out: {removing.endsSessions.map((device) => device.name ?? "unknown").join(", ")}</Dim>}
                <RowActions>
                  <RowAction label={`Remove ${name} for good`} onPress={() => void change(rest, () => removePasskey(removing))}>Remove</RowAction>
                  <RowAction onPress={() => setState(rest)}>Cancel</RowAction>
                </RowActions>
              </>
            ) : typing === undefined ? (
              <RowActions><RowAction label={`Rename ${name}`} onPress={() => setState({ ...rest, editing: { passkeyId: passkey.passkeyId, name: passkey.name ?? "" } })}>Rename</RowAction>{passkeys.length > 1 ? <RowAction label={`Remove ${name}`} onPress={() => void ask(passkey.passkeyId)}>Remove</RowAction> : null}</RowActions>
            ) : (
              <>
                <TextField aria-label={`Name for ${name}`} placeholder="Passkey" value={typing.name} onChangeText={(typed: string) => setState({ ...rest, editing: { ...typing, name: typed } })} maxLength={80} />
                <RowActions>
                  <RowAction onPress={() => void change(rest, () => renamePasskey(typing))}>Save</RowAction>
                  <RowAction onPress={() => setState(rest)}>Cancel</RowAction>
                </RowActions>
              </>
            )}
          </Row>
        );
      })}
      <YStack mx="4" my="4" items="stretch" gap="3">
        {working ? <Spinner color="color" /> : <ActionButton emphasis="primary" onPress={() => void change(state, addPasskey)}>Add a passkey</ActionButton>}
        {state.problem !== undefined ? <ErrorText mt="0" text="left">{state.problem}</ErrorText> : null}
      </YStack>
    </PageColumn>
  );
}
