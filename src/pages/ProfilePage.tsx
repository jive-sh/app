import { api } from "@jive-sh/server-client";
import { Option } from "effect";
import { useState } from "react";
import { useLiveQuery, useSessionToken, whenSignedIn } from "../liveQueries";
import { useHoldRestart } from "../appUpdate";
import { ignore } from "../ignore";
import { readGitIdentity, saveGitIdentity, type GitIdentity } from "../gitIdentity";
import { formatFailure, formatProblem } from "../problem";
import type { Account } from "../session";
import { ErrorText, Text, TextField } from "../theme/components";
import { RowProblem } from "../theme/drawSome";
import { PageColumn, Row, RowAction, RowActions } from "../theme/rows";
import { Spinner } from "../theme/tamagui";
import { UsernameSetting } from "./UsernameSetting";

const fields = [
  { key: "username", label: "Git username", maxLength: 128, keyboardType: "default" },
  { key: "email", label: "Git email", maxLength: 254, keyboardType: "email-address" },
] as const;

/** What is typed in each field, empty for a part that isn't set. */
interface Draft {
  readonly username: string;
  readonly email: string;
}
const getTyped = Option.liftPredicate((text: string) => text !== "");
const identityOf = ({ username, email }: Draft): GitIdentity => ({ maybeUsername: getTyped(username), maybeEmail: getTyped(email) });
const draftOf = ({ maybeUsername, maybeEmail }: GitIdentity): Draft => ({
  username: Option.getOrElse(maybeUsername, () => ""),
  email: Option.getOrElse(maybeEmail, () => ""),
});

interface Editing {
  readonly status: "editing";
  /** What was saved when the person began. */
  readonly before: Draft;
  readonly draft: Draft;
  readonly maybeProblem: Option.Option<string>;
}
type State = { readonly status: "shown" } | { readonly status: "saving" } | Editing;

export function ProfilePage({ account }: { readonly account: Account }) {
  return (
    <PageColumn>
      <Row role="group" aria-label="Account name">
        <UsernameSetting account={account} />
      </Row>
      <GitIdentitySettings />
    </PageColumn>
  );
}

function GitIdentitySettings() {
  const query = useLiveQuery(
    api.accounts.gitIdentity,
    whenSignedIn(useSessionToken(), (sessionToken) => ({ sessionToken })),
  );
  const [state, setState] = useState<State>({ status: "shown" });
  useHoldRestart("form", state.status === "editing" || state.status === "saving");

  if (query._tag === "Loading")
    return (
      <Row items="center" borderBottomWidth={0}>
        <Spinner color="color" />
      </Row>
    );
  if (query._tag === "Failed")
    return (
      <Row>
        <ErrorText mt="0" text="left">
          {formatFailure(query.error, "Couldn’t load your Git identity.")}
        </ErrorText>
      </Row>
    );

  const identity = readGitIdentity(query.data);
  const saved = draftOf(identity);
  const edit = () => setState({ status: "editing", before: saved, draft: saved, maybeProblem: Option.none() });
  const cancel = () => setState({ status: "shown" });
  const update = (key: keyof Draft, value: string) => {
    setState((current) => (current.status === "editing" ? { ...current, draft: { ...current.draft, [key]: value }, maybeProblem: Option.none() } : current));
  };
  const save = async ({ before, draft }: Editing) => {
    if (draft.username === before.username && draft.email === before.email) return cancel();
    setState({ status: "saving" });
    try {
      await saveGitIdentity({ before: identityOf(before), after: identityOf(draft) });
      setState({ status: "shown" });
    } catch (cause) {
      setState({ status: "editing", before, draft, maybeProblem: formatProblem(cause, "Couldn’t save your Git identity.") });
    }
  };

  return (
    <>
      {fields.map(({ key, label, maxLength, keyboardType }) => (
        <Row key={key} role="group" aria-label={label}>
          <Text color="muted-color" fontSize={14}>
            {label}
          </Text>
          {state.status === "editing" ? (
            <>
              <TextField
                aria-label={label}
                value={state.draft[key]}
                onChangeText={(value: string) => update(key, value)}
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType={keyboardType}
                maxLength={maxLength}
              />
              {state.draft[key] !== "" && (
                <RowActions>
                  <RowAction aria-label={`Clear ${label}`} onPress={() => update(key, "")}>
                    Clear
                  </RowAction>
                </RowActions>
              )}
            </>
          ) : (
            <Text fontSize={15} select="text">
              {Option.getOrElse(key === "username" ? identity.maybeUsername : identity.maybeEmail, () => "Not set")}
            </Text>
          )}
        </Row>
      ))}
      <Row borderBottomWidth={0}>
        {state.status === "shown" && (
          <RowActions>
            <RowAction onPress={edit}>Change</RowAction>
          </RowActions>
        )}
        {state.status === "saving" && <Spinner color="color" self="flex-start" />}
        {state.status === "editing" && (
          <>
            <RowProblem maybeProblem={state.maybeProblem} />
            <RowActions>
              <RowAction
                onPress={() => {
                  save(state).catch(ignore);
                }}
              >
                Save
              </RowAction>
              <RowAction onPress={cancel}>Cancel</RowAction>
            </RowActions>
          </>
        )}
      </Row>
    </>
  );
}
