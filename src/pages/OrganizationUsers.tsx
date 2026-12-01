import { useCallback, useEffect, useRef, useState } from "react";
import { useHoldRestart } from "../appUpdate";
import { addUser, loadUsers, removeUser, setUserRole, type OrganizationUser, type OrganizationUsers as Users, type Role } from "../organizationMemberships";
import { failureOf, problemOf } from "../problem";
import { ActionButton, ErrorText, Text, TextField } from "../theme/components";
import { Field, Row, RowAction, RowActions, RowName, RowTop, Segmented, Tag } from "../theme/rows";
import { Spinner, YStack } from "../theme/tamagui";
import type { OrganizationPageProps } from "./organizationTabs";

const ROLES: ReadonlyArray<{ readonly option: Role; readonly label: string }> = [{ option: "member", label: "Member" }, { option: "owner", label: "Owner" }];
const labelOf = (role: Role): string => role === "owner" ? "Owner" : "Member";
const otherOf = (role: Role): Role => role === "owner" ? "member" : "owner";

type State =
  | { readonly status: "loading" }
  | { readonly status: "shown"; readonly users: Users; readonly problem?: { readonly username: string; readonly label: string | undefined } }
  | { readonly status: "failed"; readonly message: string };

/** Users: who is in the organization and as what. Only an owner sees a role's change, Remove and Add. */
export function OrganizationUsers({ organization: { name }, onLeft }: OrganizationPageProps) {
  const [state, setState] = useState<State>({ status: "loading" });
  const [working, setWorking] = useState<string | undefined>(undefined);
  const [removing, setRemoving] = useState<string | undefined>(undefined);
  const open = useRef(true);
  useHoldRestart(working !== undefined || removing !== undefined);

  const refresh = useCallback(async () => {
    try {
      const users = await loadUsers(name);
      if (open.current) setState({ status: "shown", users });
    } catch (cause) {
      if (open.current) setState({ status: "failed", message: failureOf(cause) });
    }
  }, [name]);

  useEffect(() => {
    open.current = true;
    void refresh();
    return () => { open.current = false; };
  }, [refresh]);

  if (state.status === "loading") return <Row items="center" borderBottomWidth={0}><Spinner color="color" /></Row>;
  if (state.status === "failed") return <Row><ErrorText mt="0" text="left">{state.message}</ErrorText></Row>;
  const { users } = state;
  const change = async (user: OrganizationUser, action: () => Promise<void>, leaves: boolean) => {
    setWorking(user.username);
    setRemoving(undefined);
    try {
      await action();
      if (leaves) return await onLeft();
      await refresh();
    } catch (cause) {
      if (open.current) setState({ status: "shown", users, problem: { username: user.username, label: problemOf(cause) } });
    } finally {
      if (open.current) setWorking(undefined);
    }
  };
  const isOwner = users.role === "owner";
  const ownerCount = users.users.filter(({ role }) => role === "owner").length;
  return (
    <>
      {users.users.map((user) => (
        <Row key={user.username} role="group" aria-label={`User ${user.username}`}>
          <RowTop>
            <RowName>{user.username}</RowName>
            {user.you ? <Tag>You</Tag> : null}
            <YStack grow={1} />
            <Text fontSize={14}>{labelOf(user.role)}</Text>
          </RowTop>
          {state.problem?.username === user.username && state.problem.label !== undefined ? <ErrorText mt="0" text="left">{state.problem.label}</ErrorText> : null}
          {!isOwner || (user.role === "owner" && ownerCount === 1) ? null : working === user.username ? <Spinner color="color" self="flex-start" /> : removing === user.username ? (
            <RowActions>
              <RowAction label={`Remove ${user.username} for good`} onPress={() => void change(user, () => removeUser({ name, username: user.username }), user.you)}>Remove</RowAction>
              <RowAction onPress={() => setRemoving(undefined)}>Cancel</RowAction>
            </RowActions>
          ) : (
            <RowActions>
              <RowAction label={`Make ${user.username} ${labelOf(otherOf(user.role))}`} onPress={() => void change(user, () => setUserRole({ name, username: user.username, role: otherOf(user.role) }), false)}>{`Make ${labelOf(otherOf(user.role)).toLowerCase()}`}</RowAction>
              <RowAction label={`Remove ${user.username}`} onPress={() => setRemoving(user.username)}>Remove</RowAction>
            </RowActions>
          )}
        </Row>
      ))}
      {isOwner ? <AddUser name={name} onAdded={refresh} /> : null}
    </>
  );
}

function AddUser({ name, onAdded }: { readonly name: string; readonly onAdded: () => Promise<void> }) {
  const [username, setUsername] = useState("");
  const [role, setRole] = useState<Role>("member");
  const [state, setState] = useState<{ readonly status: "editing"; readonly problem?: string | undefined } | { readonly status: "adding" }>({ status: "editing" });
  useHoldRestart(state.status === "adding" || username !== "");

  const submit = async () => {
    setState({ status: "adding" });
    try {
      await addUser({ name, username: username.trim(), role });
      await onAdded();
      setUsername("");
      setState({ status: "editing" });
    } catch (cause) {
      setState({ status: "editing", problem: problemOf(cause) });
    }
  };

  return (
    <YStack role="group" aria-label="Add user">
      <Field name="Username"><TextField aria-label="Username" value={username} onChangeText={setUsername} autoCapitalize="none" maxLength={80} /></Field>
      <Field name="Role"><Segmented name="Role" options={ROLES} chosen={role} onChoose={setRole} /></Field>
      <YStack mx="4" my="4" items="stretch">
        {state.status === "adding" ? <Spinner color="color" /> : <ActionButton emphasis="primary" onPress={() => void submit()}>Add</ActionButton>}
        {state.status === "editing" && state.problem !== undefined ? <ErrorText text="left">{state.problem}</ErrorText> : null}
      </YStack>
    </YStack>
  );
}
