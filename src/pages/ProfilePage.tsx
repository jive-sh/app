import { useState } from "react";
import { useLiveQuery, useLiveSession } from "../liveQueries";
import { useHoldRestart } from "../appUpdate";
import { gitIdentity, saveGitIdentity, type GitIdentity } from "../gitIdentity";
import { failureOf, problemOf } from "../problem";
import type { Account } from "../session";
import { ErrorText, Text, TextField } from "../theme/components";
import { PageColumn, Row, RowAction, RowActions } from "../theme/rows";
import { Spinner } from "../theme/tamagui";
import { UsernameSetting } from "./UsernameSetting";

const fields = [
  { key: "gitUsername", label: "Git username", maxLength: 128 },
  { key: "gitEmail", label: "Git email", maxLength: 254 },
] as const;

type Draft = Record<keyof GitIdentity, string>;
type State =
  | { readonly status: "shown" }
  | { readonly status: "saving" }
  | { readonly status: "editing"; readonly identity: GitIdentity; readonly draft: Draft; readonly problem?: string | undefined };

export function ProfilePage({ account }: { readonly account: Account }) {
  return (
    <PageColumn>
      <Row role="group" aria-label="Account name"><UsernameSetting account={account} /></Row>
      <GitIdentitySettings />
    </PageColumn>
  );
}

function GitIdentitySettings() {
  const token = useLiveSession();
  const query = useLiveQuery(gitIdentity, token === undefined ? "skip" : { sessionToken: token });
  const [state, setState] = useState<State>({ status: "shown" });
  useHoldRestart(state.status === "editing" || state.status === "saving");

  if (query.status === "pending") return <Row items="center" borderBottomWidth={0}><Spinner color="color" /></Row>;
  if (query.status === "error") return <Row><ErrorText mt="0" text="left">{failureOf(query.error)}</ErrorText></Row>;

  const identity = query.data;
  const edit = () => setState({ status: "editing", identity, draft: { gitUsername: identity.gitUsername ?? "", gitEmail: identity.gitEmail ?? "" } });
  const cancel = () => setState({ status: "shown" });
  const update = (key: keyof GitIdentity, value: string) => {
    setState((current) => current.status === "editing" ? { ...current, draft: { ...current.draft, [key]: value }, problem: undefined } : current);
  };
  const save = async ({ draft, identity }: Extract<State, { status: "editing" }>) => {
    const usernameChanged = draft.gitUsername !== (identity.gitUsername ?? "");
    const emailChanged = draft.gitEmail !== (identity.gitEmail ?? "");
    if (!usernameChanged && !emailChanged) return cancel();
    const changes = {
      ...(usernameChanged ? { gitUsername: draft.gitUsername || null } : {}),
      ...(emailChanged ? { gitEmail: draft.gitEmail || null } : {}),
    };
    setState({ status: "saving" });
    try {
      await saveGitIdentity(changes);
      setState({ status: "shown" });
    } catch (cause) {
      setState({ status: "editing", identity, draft, problem: problemOf(cause) });
    }
  };

  return (
    <>
      {fields.map(({ key, label, maxLength }) => (
        <Row key={key} role="group" aria-label={label}>
          <Text color="muted-color" fontSize={14}>{label}</Text>
          {state.status === "editing" ? (
            <>
              <TextField aria-label={label} value={state.draft[key]} onChangeText={(value: string) => update(key, value)}
                autoCapitalize="none" autoCorrect={false} keyboardType={key === "gitEmail" ? "email-address" : "default"} maxLength={maxLength} />
              {state.draft[key] === "" ? null : <RowActions><RowAction label={`Clear ${label}`} onPress={() => update(key, "")}>Clear</RowAction></RowActions>}
            </>
          ) : <Text fontSize={15} select="text">{identity[key] ?? "Not set"}</Text>}
        </Row>
      ))}
      <Row borderBottomWidth={0}>
        {state.status === "shown" ? <RowActions><RowAction onPress={edit}>Change</RowAction></RowActions>
          : state.status === "saving" ? <Spinner color="color" self="flex-start" />
            : <>
              {state.problem === undefined ? null : <ErrorText mt="0" text="left">{state.problem}</ErrorText>}
              <RowActions><RowAction onPress={() => void save(state)}>Save</RowAction><RowAction onPress={cancel}>Cancel</RowAction></RowActions>
            </>}
      </Row>
    </>
  );
}
