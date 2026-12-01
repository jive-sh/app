import { useCallback, useEffect, useState } from "react";
import { useHoldRestart } from "../appUpdate";
import { clipboard } from "../clipboard";
import { addPasskey, askToRemovePasskey, loadKeychain, messageOf, removePasskey, renamePasskey, type Passkey, type PasskeyRemoval } from "../session";
import { ActionButton, ErrorText, PublicKeyText, TextField } from "../theme/components";
import { Dim, PageColumn, Row, RowAction, RowActions, RowLabel, RowName } from "../theme/rows";
import { Spinner, YStack } from "../theme/tamagui";
import { passkeyText } from "./deviceTexts";

type Shown = {
  readonly status: "shown";
  readonly publicKey: string;
  readonly passkeys: ReadonlyArray<Passkey>;
  readonly at: number;
  readonly copied?: boolean;
  readonly editing?: { readonly passkeyId: string; readonly name: string };
  /** A passkey about to be removed, and what that signs out. */
  readonly removing?: PasskeyRemoval;
  readonly problem?: string;
};
type State = { readonly status: "loading" } | Shown | { readonly status: "failed"; readonly message: string };

/**
 * Account, Keychain (`keychain:list`): the account's SSH public key, which the server holds and signs commits and pushes
 * with, shown in full as one OpenSSH line so the person can add it to GitHub, with Copy; and the account's passkeys, each
 * with its name, when it was added and last used, Rename and, when it isn't the only one, Remove, which says what it signs
 * out before another passkey says yes; and Add a passkey, which asks for one the account already has.
 */
export function KeychainPage() {
  const [state, setState] = useState<State>({ status: "loading" });
  const [working, setWorking] = useState(false);
  useHoldRestart(working || (state.status === "shown" && state.editing !== undefined));

  const refresh = useCallback(async () => {
    try {
      const { sshPublicKey, passkeys } = await loadKeychain();
      setState({ status: "shown", publicKey: sshPublicKey, passkeys, at: Date.now() });
    } catch (cause) {
      setState({ status: "failed", message: `Jive could not read your keychain: ${messageOf(cause)}` });
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const change = useCallback(async (shown: Shown, action: () => Promise<void>) => {
    const { problem: _, ...before } = shown;
    setState(before);
    setWorking(true);
    try {
      await action();
      await refresh();
    } catch (cause) {
      setState({ ...before, problem: messageOf(cause) });
    } finally {
      setWorking(false);
    }
  }, [refresh]);

  const copy = useCallback(async (shown: Shown) => {
    try {
      await clipboard.write(shown.publicKey);
      setState({ ...shown, copied: true });
    } catch (cause) {
      setState({ ...shown, problem: `Copying failed: ${messageOf(cause)}` });
    }
  }, []);

  if (state.status === "loading") return <PageColumn><Row items="center" borderBottomWidth={0}><Spinner color="color" /></Row></PageColumn>;
  if (state.status === "failed") return <PageColumn><Row><ErrorText mt="0">{state.message}</ErrorText></Row></PageColumn>;
  const { editing, removing, ...rest } = state;
  const ask = async (passkeyId: string) => {
    const { problem: _, ...before } = rest;
    setWorking(true);
    try {
      setState({ ...before, removing: await askToRemovePasskey(passkeyId) });
    } catch (cause) {
      setState({ ...before, problem: messageOf(cause) });
    } finally {
      setWorking(false);
    }
  };
  return (
    <PageColumn>
      <RowLabel>SSH key</RowLabel>
      <Row role="group" aria-label="SSH key">
        <PublicKeyText aria-label="SSH public key" select="text" maxW="100%">{state.publicKey}</PublicKeyText>
        <RowActions><RowAction onPress={() => void copy(state)}>{state.copied === true ? "Copied" : "Copy"}</RowAction></RowActions>
      </Row>
      <RowLabel>Passkeys</RowLabel>
      {state.passkeys.map((passkey) => {
        const name = passkey.name ?? "Passkey";
        const typing = editing?.passkeyId === passkey.passkeyId ? editing : undefined;
        return (
          <Row key={passkey.passkeyId} role="group" aria-label={`Passkey ${name}`}>
            <RowName>{name}</RowName>
            <Dim>{passkeyText({ passkey, now: state.at })}</Dim>
            {removing?.passkeyId === passkey.passkeyId ? (
              <>
                {removing.endsSessions.length === 0 ? null : <Dim>Signs out {removing.endsSessions.map((device) => device.name ?? "unknown").join(", ")}</Dim>}
                <RowActions>
                  <RowAction label={`Remove ${name} for good`} onPress={() => void change(rest, () => removePasskey(removing))}>Remove</RowAction>
                  <RowAction onPress={() => setState(rest)}>Cancel</RowAction>
                </RowActions>
              </>
            ) : typing === undefined ? (
              <RowActions><RowAction label={`Rename ${name}`} onPress={() => setState({ ...rest, editing: { passkeyId: passkey.passkeyId, name: passkey.name ?? "" } })}>Rename</RowAction>{state.passkeys.length > 1 ? <RowAction label={`Remove ${name}`} onPress={() => void ask(passkey.passkeyId)}>Remove</RowAction> : null}</RowActions>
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
