import { Option } from "effect";
import { useState } from "react";
import { useHoldRestart } from "../appUpdate";
import { addUser, removeUser, setUserRole, useOrganizationUsers, type OrganizationUser, type Role } from "../organizationUsersData";
import { failureOf, getProblemLabel } from "../problem";
import { ErrorText, PageButton, Text, TextField } from "../theme/components";
import { drawSome, RowProblem } from "../theme/drawSome";
import { Field, Row, RowAction, RowActions, RowName, RowTop, Segmented, Tag } from "../theme/rows";
import { Spinner, YStack } from "../theme/tamagui";
import type { OrganizationTabProps } from "./organizationTabs";

const ROLES: ReadonlyArray<{ readonly option: Role; readonly label: string }> = [
  { option: "member", label: "Member" },
  { option: "owner", label: "Owner" },
];
const labelOf = (role: Role): string => (role === "owner" ? "Owner" : "Member");
const otherOf = (role: Role): Role => (role === "owner" ? "member" : "owner");

/** Users: who is in the organization and as what. Only an owner sees a role's change, Remove and Add. */
export function OrganizationUsers({ organization: { name }, onLeft }: OrganizationTabProps) {
  const query = useOrganizationUsers(name);
  const [maybeProblem, setProblem] = useState(Option.none<{ readonly username: string; readonly label: string }>());
  const [maybeWorking, setWorking] = useState(Option.none<string>());
  const [maybeRemoving, setRemoving] = useState(Option.none<string>());
  useHoldRestart(Option.isSome(maybeWorking) || Option.isSome(maybeRemoving));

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
          {failureOf(query.error)}
        </ErrorText>
      </Row>
    );
  const users = query.data;
  const change = async ({ username }: OrganizationUser, action: () => Promise<void>, leaves: boolean) => {
    setWorking(Option.some(username));
    setProblem(Option.none());
    setRemoving(Option.none());
    try {
      await action();
      if (leaves) return await onLeft();
    } catch (cause) {
      setProblem(Option.map(getProblemLabel(cause), (label) => ({ username, label })));
    } finally {
      setWorking(Option.none());
    }
  };
  const isOwner = users.role === "owner";
  const ownerCount = users.users.filter(({ role }) => role === "owner").length;
  /** What an owner can do with a user. An organization keeps its last owner. */
  const actionsOf = (user: OrganizationUser) => {
    const { username, role, you } = user;
    const other = otherOf(role);
    if (!isOwner || (role === "owner" && ownerCount === 1)) return <></>;
    if (Option.contains(maybeWorking, username)) return <Spinner color="color" self="flex-start" />;
    if (Option.contains(maybeRemoving, username))
      return (
        <RowActions>
          <RowAction
            aria-label={`Remove ${username} for good`}
            onPress={() => {
              change(user, () => removeUser({ name, username }), you);
            }}
          >
            Remove
          </RowAction>
          <RowAction onPress={() => setRemoving(Option.none())}>Cancel</RowAction>
        </RowActions>
      );
    return (
      <RowActions>
        <RowAction
          aria-label={`Make ${username} ${labelOf(other)}`}
          onPress={() => {
            change(user, () => setUserRole({ name, username, role: other }), false);
          }}
        >{`Make ${labelOf(other).toLowerCase()}`}</RowAction>
        <RowAction aria-label={`Remove ${username}`} onPress={() => setRemoving(Option.some(username))}>
          Remove
        </RowAction>
      </RowActions>
    );
  };
  return (
    <>
      {users.users.map((user) => (
        <Row key={user.username} role="group" aria-label={`User ${user.username}`}>
          <RowTop>
            <RowName>{user.username}</RowName>
            {user.you && <Tag>You</Tag>}
            <YStack grow={1} />
            <Text fontSize={14}>{labelOf(user.role)}</Text>
          </RowTop>
          <RowProblem
            maybeProblem={Option.map(
              Option.filter(maybeProblem, ({ username }) => username === user.username),
              ({ label }) => label,
            )}
          />
          {actionsOf(user)}
        </Row>
      ))}
      {isOwner && <AddUser name={name} />}
    </>
  );
}

function AddUser({ name }: { readonly name: string }) {
  const [username, setUsername] = useState("");
  const [role, setRole] = useState<Role>("member");
  const [adding, setAdding] = useState(false);
  const [maybeProblem, setProblem] = useState(Option.none<string>());
  useHoldRestart(adding || username !== "");

  const submit = async () => {
    setAdding(true);
    setProblem(Option.none());
    try {
      await addUser({ name, username: username.trim(), role });
      setUsername("");
    } catch (cause) {
      setProblem(getProblemLabel(cause));
    }
    setAdding(false);
  };

  return (
    <YStack role="group" aria-label="Add user">
      <Field name="Username">
        <TextField aria-label="Username" value={username} onChangeText={setUsername} autoCapitalize="none" maxLength={80} />
      </Field>
      <Field name="Role">
        <Segmented name="Role" options={ROLES} chosen={role} onChoose={setRole} />
      </Field>
      <YStack mx="4" my="4" items="stretch">
        {adding ? (
          <Spinner color="color" />
        ) : (
          <PageButton
            emphasis="primary"
            onPress={() => {
              submit();
            }}
          >
            Add
          </PageButton>
        )}
        {drawSome(maybeProblem, (problem) => (
          <ErrorText text="left">{problem}</ErrorText>
        ))}
      </YStack>
    </YStack>
  );
}
