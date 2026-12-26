import { api } from "@jive-sh/server-client";
import { Option } from "effect";
import { useState } from "react";
import { useLiveQuery, useLiveSession } from "../liveQueries";
import { useHoldRestart } from "../appUpdate";
import { clipboard } from "../clipboard";
import { addPasskey, askToRemovePasskey, removePasskey, renamePasskey, type PasskeyRemoval } from "../session";
import { failureOf, problemOf } from "../problem";
import { ActionButton, ErrorText, PublicKeyText, TextField } from "../theme/components";
import { Dim, PageColumn, Row, RowAction, RowActions, RowLabel, RowName } from "../theme/rows";
import { Spinner, YStack } from "../theme/tamagui";
import { passkeyText } from "./deviceTexts";

type Interaction = {
  readonly copied?: boolean;
  readonly editing?: { readonly passkeyId: string; readonly name: string };
  /** A passkey about to be removed, and what that signs out. */
  readonly removing?: PasskeyRemoval;
  readonly problem?: string | undefined;
};

/**
 * Account, Keychain (`keychain:list`): the account's SSH public key, which the server holds and signs commits and pushes
 * with, shown in full as one OpenSSH line so the person can add it to GitHub, with Copy; and the account's passkeys, each
 * with its name, when it was added and last used, Rename and, when it isn't the only one, Remove, which says what it signs
 * out before another passkey says yes; and Add a passkey, which asks for one the account already has.
 */
export function KeychainPage() {
  const token = useLiveSession();
  const query = useLiveQuery(api.keychain.list, token === undefined ? "skip" : { sessionToken: token });
  const [state, setState] = useState<Interaction>({});
  const [working, setWorking] = useState(false);
  useHoldRestart(working || state.editing !== undefined || state.removing !== undefined);

  if (query._tag === "Loading") return <PageColumn><Row items="center" borderBottomWidth={0}><Spinner color="color" /></Row></PageColumn>;
  if (query._tag === "Failed") return <PageColumn><Row><ErrorText mt="0">{failureOf(query.error)}</ErrorText></Row></PageColumn>;
  const { sshPublicKey, passkeys } = query.data;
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

  const copy = async () => {
    try {
      await clipboard.write(sshPublicKey);
      setState((current) => ({ ...current, copied: true }));
    } catch {
      setState((current) => ({ ...current, problem: "Not copied" }));
    }
  };

  const ask = async (passkeyId: string) => {
    const { problem: _, ...before } = rest;
    setWorking(true);
    try {
      setState({ ...before, removing: await askToRemovePasskey(passkeyId) });
    } catch (cause) {
      setState({ ...before, problem: problemOf(cause) });
    } finally {
      setWorking(false);
    }
  };
  return (
    <PageColumn>
      <RowLabel>SSH key</RowLabel>
      <Row role="group" aria-label="SSH key">
        <PublicKeyText aria-label="SSH public key" select="text" maxW="100%">{sshPublicKey}</PublicKeyText>
        <RowActions><RowAction onPress={() => void copy()}>{state.copied === true ? "Copied" : "Copy"}</RowAction></RowActions>
      </Row>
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
                {removing.endsSessions.length === 0 ? null : <Dim>Signs out: {removing.endsSessions.map(({ maybeName }) => Option.getOrElse(maybeName, () => "unknown")).join(", ")}</Dim>}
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
