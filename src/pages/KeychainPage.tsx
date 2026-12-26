import { api } from "@jive-sh/server-client";
import { Option } from "effect";
import { useState } from "react";
import { useLiveQuery, useSessionToken, whenSignedIn } from "../liveQueries";
import { useHoldRestart } from "../appUpdate";
import { clipboard } from "../clipboard";
import { addPasskey, askToRemovePasskey, removePasskey, renamePasskey, type Passkey, type PasskeyRemoval } from "../session";
import { failureOf, getProblemLabel } from "../problem";
import { ErrorText, PageButton, PublicKeyText, TextField } from "../theme/components";
import { RowProblem } from "../theme/drawSome";
import { Dim, PageColumn, Row, RowAction, RowActions, RowLabel, RowName } from "../theme/rows";
import { Spinner, YStack } from "../theme/tamagui";
import { passkeyText, UNKNOWN } from "./deviceTexts";

interface Naming {
  readonly passkeyId: string;
  readonly name: string;
}
interface Interaction {
  readonly copied: boolean;
  readonly maybeEditing: Option.Option<Naming>;
  /** A passkey about to be removed, and what that signs out. */
  readonly maybeRemoving: Option.Option<PasskeyRemoval>;
  readonly maybeProblem: Option.Option<string>;
}
const UNTOUCHED: Interaction = { copied: false, maybeEditing: Option.none(), maybeRemoving: Option.none(), maybeProblem: Option.none() };

/**
 * Account, Keychain (`keychain:list`): the account's SSH public key, which the server holds and signs commits and pushes
 * with, shown in full as one OpenSSH line so the person can add it to GitHub, with Copy; and the account's passkeys, each
 * with its name, when it was added and last used, Rename and, when it isn't the only one, Remove, which says what it signs
 * out before another passkey says yes; and Add a passkey, which asks for one the account already has.
 */
export function KeychainPage() {
  const query = useLiveQuery(
    api.keychain.list,
    whenSignedIn(useSessionToken(), (sessionToken) => ({ sessionToken })),
  );
  const [state, setState] = useState(UNTOUCHED);
  const [working, setWorking] = useState(false);
  useHoldRestart(working || Option.isSome(state.maybeEditing) || Option.isSome(state.maybeRemoving));

  if (query._tag === "Loading")
    return (
      <PageColumn>
        <Row items="center" borderBottomWidth={0}>
          <Spinner color="color" />
        </Row>
      </PageColumn>
    );
  if (query._tag === "Failed")
    return (
      <PageColumn>
        <Row>
          <ErrorText mt="0">{failureOf(query.error)}</ErrorText>
        </Row>
      </PageColumn>
    );
  const { sshPublicKey, passkeys } = query.data;
  /** With no passkey being named or removed. */
  const rest: Interaction = { ...state, maybeEditing: Option.none(), maybeRemoving: Option.none() };

  const change = async (previous: Interaction, action: () => Promise<void>) => {
    const before = { ...previous, maybeProblem: Option.none() };
    setState(before);
    setWorking(true);
    try {
      await action();
      setState(UNTOUCHED);
    } catch (cause) {
      setState({ ...before, maybeProblem: getProblemLabel(cause) });
    } finally {
      setWorking(false);
    }
  };

  const copy = async () => {
    try {
      await clipboard.write(sshPublicKey);
      setState((current) => ({ ...current, copied: true }));
    } catch {
      setState((current) => ({ ...current, maybeProblem: Option.some("Not copied") }));
    }
  };

  const ask = async (passkeyId: string) => {
    const before = { ...rest, maybeProblem: Option.none() };
    setWorking(true);
    try {
      setState({ ...before, maybeRemoving: Option.some(await askToRemovePasskey(passkeyId)) });
    } catch (cause) {
      setState({ ...before, maybeProblem: getProblemLabel(cause) });
    } finally {
      setWorking(false);
    }
  };

  const edit = (naming: Naming) => setState({ ...rest, maybeEditing: Option.some(naming) });
  const cancel = <RowAction onPress={() => setState(rest)}>Cancel</RowAction>;
  /** What can be done with a passkey: name it, remove it, or finish either once it has begun. */
  const actionsOf = (passkey: Passkey, name: string) => {
    const isThis = ({ passkeyId }: { readonly passkeyId: string }) => passkeyId === passkey.passkeyId;
    const maybeRemoving = Option.filter(state.maybeRemoving, isThis);
    if (Option.isSome(maybeRemoving)) {
      const removal = maybeRemoving.value;
      return (
        <>
          {removal.endsSessions.length > 0 && (
            <Dim>Signs out: {removal.endsSessions.map(({ maybeName }) => Option.getOrElse(maybeName, () => UNKNOWN)).join(", ")}</Dim>
          )}
          <RowActions>
            <RowAction
              aria-label={`Remove ${name} for good`}
              onPress={() => {
                change(rest, () => removePasskey(removal));
              }}
            >
              Remove
            </RowAction>
            {cancel}
          </RowActions>
        </>
      );
    }
    const maybeTyping = Option.filter(state.maybeEditing, isThis);
    if (Option.isSome(maybeTyping)) {
      const typing = maybeTyping.value;
      return (
        <>
          <TextField
            aria-label={`Name for ${name}`}
            placeholder="Passkey"
            value={typing.name}
            onChangeText={(typed: string) => edit({ ...typing, name: typed })}
            maxLength={80}
          />
          <RowActions>
            <RowAction
              onPress={() => {
                change(rest, () => renamePasskey(typing));
              }}
            >
              Save
            </RowAction>
            {cancel}
          </RowActions>
        </>
      );
    }
    const { passkeyId } = passkey;
    return (
      <RowActions>
        <RowAction aria-label={`Rename ${name}`} onPress={() => edit({ passkeyId, name: Option.getOrElse(Option.fromUndefinedOr(passkey.name), () => "") })}>
          Rename
        </RowAction>
        {passkeys.length > 1 && (
          <RowAction
            aria-label={`Remove ${name}`}
            onPress={() => {
              ask(passkeyId);
            }}
          >
            Remove
          </RowAction>
        )}
      </RowActions>
    );
  };

  return (
    <PageColumn>
      <RowLabel>SSH key</RowLabel>
      <Row role="group" aria-label="SSH key">
        <PublicKeyText aria-label="SSH public key" select="text" maxW="100%">
          {sshPublicKey}
        </PublicKeyText>
        <RowActions>
          <RowAction
            onPress={() => {
              copy();
            }}
          >
            {state.copied ? "Copied" : "Copy"}
          </RowAction>
        </RowActions>
      </Row>
      <RowLabel>Passkeys</RowLabel>
      {passkeys.map((passkey) => {
        const name = Option.getOrElse(Option.fromUndefinedOr(passkey.name), () => "Passkey");
        return (
          <Row key={passkey.passkeyId} role="group" aria-label={`Passkey ${name}`}>
            <RowName>{name}</RowName>
            <Dim>{passkeyText({ passkey, now: Date.now() })}</Dim>
            {actionsOf(passkey, name)}
          </Row>
        );
      })}
      <YStack mx="4" my="4" items="stretch" gap="3">
        {working ? (
          <Spinner color="color" />
        ) : (
          <PageButton
            emphasis="primary"
            onPress={() => {
              change(state, addPasskey);
            }}
          >
            Add a passkey
          </PageButton>
        )}
        <RowProblem maybeProblem={state.maybeProblem} />
      </YStack>
    </PageColumn>
  );
}
