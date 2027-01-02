import { api } from "@jive-sh/server-client";
import { Option } from "effect";
import { useState } from "react";
import { useLiveQuery, useSessionToken, whenSignedIn } from "../liveQueries";
import { useHoldRestart } from "../appUpdate";
import { ignore } from "../ignore";
import { addPasskey, askToRemovePasskey, removePasskey, renamePasskey, type Passkey, type PasskeyRemoval } from "../session";
import { formatFailure, formatProblem } from "../problem";
import { ErrorText, PageButton, TextField } from "../theme/components";
import { RowProblem } from "../theme/drawSome";
import { Dim, PageColumn, Row, RowAction, RowActions, RowLabel, RowName } from "../theme/rows";
import { Spinner, YStack } from "../theme/tamagui";
import { passkeyText, UNKNOWN } from "./deviceTexts";

interface Naming {
  readonly passkeyId: string;
  readonly name: string;
}
interface Interaction {
  readonly maybeEditing: Option.Option<Naming>;
  /** A passkey about to be removed, and what that signs out. */
  readonly maybeRemoving: Option.Option<PasskeyRemoval>;
  readonly maybeProblem: Option.Option<string>;
}
const UNTOUCHED: Interaction = { maybeEditing: Option.none(), maybeRemoving: Option.none(), maybeProblem: Option.none() };

/** Adding a passkey requires an existing one. Removing a passkey asks for another and shows which devices will sign out. */
export function KeychainPage() {
  const query = useLiveQuery(
    api.keychain.list,
    whenSignedIn(useSessionToken(), (sessionToken) => ({ sessionToken })),
  );
  const [state, setState] = useState(UNTOUCHED);
  const [working, setWorking] = useState(false);
  useHoldRestart("form", working || Option.isSome(state.maybeEditing) || Option.isSome(state.maybeRemoving));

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
          <ErrorText mt="0">{formatFailure(query.error, "Couldn’t load your keychain.")}</ErrorText>
        </Row>
      </PageColumn>
    );
  const { passkeys } = query.data;
  /** With no passkey being named or removed. */
  const rest: Interaction = { ...state, maybeEditing: Option.none(), maybeRemoving: Option.none() };

  const change = async (previous: Interaction, whatFailed: string, action: () => Promise<void>) => {
    const before = { ...previous, maybeProblem: Option.none() };
    setState(before);
    setWorking(true);
    try {
      await action();
      setState(UNTOUCHED);
    } catch (cause) {
      setState({ ...before, maybeProblem: formatProblem(cause, whatFailed) });
    } finally {
      setWorking(false);
    }
  };

  const ask = async (passkeyId: string) => {
    const before = { ...rest, maybeProblem: Option.none() };
    setWorking(true);
    try {
      setState({ ...before, maybeRemoving: Option.some(await askToRemovePasskey(passkeyId)) });
    } catch (cause) {
      setState({ ...before, maybeProblem: formatProblem(cause, "Couldn’t prepare passkey removal.") });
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
                change(rest, "Couldn’t remove this passkey.", () => removePasskey(removal)).catch(ignore);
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
                change(rest, "Couldn’t rename this passkey.", () => renamePasskey(typing)).catch(ignore);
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
              ask(passkeyId).catch(ignore);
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
              change(state, "Couldn’t add a passkey.", addPasskey).catch(ignore);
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
