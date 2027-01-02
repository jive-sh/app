import { Option } from "effect";
import { useState } from "react";
import { useHoldRestart } from "../appUpdate";
import { ignore } from "../ignore";
import { dataOf } from "../liveQueries";
import {
  defaultTeamsForNewUser,
  derivedServerRole,
  isLastAdminError,
  removeMemberTeams,
  setMemberTeams,
  teamsForAccount,
  toggleTeamSelection,
  useOrganizationTeams,
  type OrganizationTeamSummary,
} from "../organizationTeamsData";
import { addUser, removeUser, setUserRole, useOrganizationUsers, type OrganizationUser, type Role } from "../organizationUsersData";
import { formatFailure, formatProblem } from "../problem";
import type { Organization } from "../session";
import { ErrorText, PageButton, Text, TextField } from "../theme/components";
import { drawSome, RowProblem } from "../theme/drawSome";
import { CheckboxRow, Dim, Field, Row, RowAction, RowActions, RowName, RowTop, Segmented, Tag } from "../theme/rows";
import { Spinner, XStack, YStack } from "../theme/tamagui";
import type { OrganizationTabProps } from "./organizationTabs";

const ROLES: ReadonlyArray<{ readonly option: Role; readonly label: string }> = [
  { option: "member", label: "Member" },
  { option: "owner", label: "Owner" },
];
const labelOf = (role: Role): string => (role === "owner" ? "Owner" : "Member");
const otherOf = (role: Role): Role => (role === "owner" ? "member" : "owner");

/** Users: who is in the organization and which teams (or role) they belong to. */
export function OrganizationUsers({ organization, onLeft }: OrganizationTabProps) {
  const { name } = organization;
  const query = useOrganizationUsers(name);
  const teamsQuery = useOrganizationTeams(organization);
  const [maybeProblem, setProblem] = useState(Option.none<{ readonly username: string; readonly label: string }>());
  const [maybeWorking, setWorking] = useState(Option.none<string>());
  const [maybeRemoving, setRemoving] = useState(Option.none<string>());
  const [maybeEditing, setEditing] = useState(Option.none<{ readonly username: string; readonly teams: ReadonlyArray<string> }>());
  useHoldRestart("form", Option.isSome(maybeWorking) || Option.isSome(maybeRemoving) || Option.isSome(maybeEditing));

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
          {formatFailure(query.error, "Couldn’t load organization users.")}
        </ErrorText>
      </Row>
    );
  const users = query.data;
  const maybeTeamsData = Option.filter(dataOf(teamsQuery), ({ teams }) => teams.length > 0);
  const change = async ({ username }: OrganizationUser, whatFailed: string, action: () => Promise<void>, leaves: boolean) => {
    setWorking(Option.some(username));
    setProblem(Option.none());
    setRemoving(Option.none());
    try {
      await action();
      if (leaves) return await onLeft();
    } catch (cause) {
      setProblem(Option.map(formatProblem(cause, whatFailed), (label) => ({ username, label })));
    } finally {
      setWorking(Option.none());
    }
  };
  const isOwner = users.role === "owner";
  const canManageTeams = Option.exists(maybeTeamsData, ({ canManage }) => canManage);
  const ownerCount = users.users.filter(({ role }) => role === "owner").length;
  const canEditUserTeams = (user: OrganizationUser) => canManageTeams && Option.isSome(user.maybeAccountId);
  const canRemoveUser = (user: OrganizationUser) => isOwner && !(user.role === "owner" && ownerCount === 1);

  const saveTeams = async (user: OrganizationUser, nextTeams: ReadonlyArray<string>) => {
    if (Option.isNone(user.maybeAccountId)) return;
    const account = user.maybeAccountId.value;
    await change(
      user,
      "Couldn’t save teams for this user.",
      async () => {
        await setMemberTeams({ organization, account, teams: nextTeams });
        const nextRole = derivedServerRole(nextTeams);
        if (isOwner && nextRole !== user.role) {
          await setUserRole({ name, username: user.username, role: nextRole });
        }
        setEditing(Option.none());
      },
      false,
    );
  };

  const removeOrgUser = async (user: OrganizationUser) => {
    if (Option.isSome(maybeTeamsData) && Option.isSome(user.maybeAccountId)) {
      try {
        await removeMemberTeams({ organization, account: user.maybeAccountId.value });
      } catch (cause) {
        if (isLastAdminError(cause)) throw cause;
      }
    }
    await removeUser({ name, username: user.username });
  };

  /** What the signed-in account can do with a user. An organization keeps its last owner / admin. */
  const actionsOf = (user: OrganizationUser, maybeUserTeams: Option.Option<ReadonlyArray<string>>) => {
    const { username, role, you } = user;
    if (Option.contains(maybeWorking, username)) return <Spinner color="color" self="flex-start" />;
    if (Option.contains(maybeRemoving, username))
      return (
        <RowActions>
          <RowAction
            aria-label={`Remove ${username} for good`}
            onPress={() => {
              change(user, "Couldn’t remove this user.", () => removeOrgUser(user), you).catch(ignore);
            }}
          >
            Remove
          </RowAction>
          <RowAction onPress={() => setRemoving(Option.none())}>Cancel</RowAction>
        </RowActions>
      );
    const maybeEditingUser = Option.filter(maybeEditing, (entry) => entry.username === username);
    if (Option.isSome(maybeTeamsData) && Option.isSome(maybeEditingUser)) {
      const editing = maybeEditingUser.value;
      return (
        <>
          <YStack role="group" aria-label={`Teams for ${username}`} borderTopWidth={1} borderColor="line-color">
            {maybeTeamsData.value.teams.map((team) => (
              <CheckboxRow
                key={team.name}
                name={team.name}
                maybeDetail={Option.none()}
                maybeNote={Option.none()}
                maybeBadge={Option.none()}
                checked={editing.teams.includes(team.name)}
                onPress={() => setEditing(Option.some({ username, teams: toggleTeamSelection(editing.teams, team.name) }))}
              />
            ))}
          </YStack>
          <RowActions>
            <RowAction
              aria-label={`Save teams for ${username}`}
              onPress={() => {
                saveTeams(user, editing.teams).catch(ignore);
              }}
            >
              Save
            </RowAction>
            <RowAction
              onPress={() => {
                setEditing(Option.none());
                setProblem(Option.none());
              }}
            >
              Cancel
            </RowAction>
          </RowActions>
        </>
      );
    }
    if (Option.isSome(maybeTeamsData)) {
      if (!canEditUserTeams(user) && !canRemoveUser(user)) return <></>;
      return (
        <RowActions>
          {canEditUserTeams(user) && (
            <RowAction
              aria-label={`Edit teams for ${username}`}
              onPress={() => {
                setRemoving(Option.none());
                setProblem(Option.none());
                setEditing(Option.some({ username, teams: Option.getOrElse(maybeUserTeams, () => []) }));
              }}
            >
              Edit teams
            </RowAction>
          )}
          {canRemoveUser(user) && (
            <RowAction
              aria-label={`Remove ${username}`}
              onPress={() => {
                setEditing(Option.none());
                setRemoving(Option.some(username));
              }}
            >
              Remove
            </RowAction>
          )}
        </RowActions>
      );
    }
    const other = otherOf(role);
    if (!isOwner || (role === "owner" && ownerCount === 1)) return <></>;
    return (
      <RowActions>
        <RowAction
          aria-label={`Make ${username} ${labelOf(other)}`}
          onPress={() => {
            change(user, "Couldn’t update this user’s role.", () => setUserRole({ name, username, role: other }), false).catch(ignore);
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
      {users.users.map((user) => {
        const maybeUserTeams = Option.map(maybeTeamsData, ({ memberships }) => teamsForAccount(memberships, user.maybeAccountId, user.role));
        return (
          <Row key={user.username} role="group" aria-label={`User ${user.username}`}>
            <RowTop>
              <RowName>{user.username}</RowName>
              {user.you && <Tag>You</Tag>}
              <YStack grow={1} />
              {Option.match(maybeUserTeams, {
                onNone: () => <Text fontSize={14}>{labelOf(user.role)}</Text>,
                onSome: (userTeams) =>
                  userTeams.length > 0 ? (
                    <XStack flexWrap="wrap" gap="1-5" justify="flex-end">
                      {userTeams.map((team) => (
                        <Tag key={team}>{team}</Tag>
                      ))}
                    </XStack>
                  ) : (
                    <Dim>No teams</Dim>
                  ),
              })}
            </RowTop>
            <RowProblem
              maybeProblem={Option.map(
                Option.filter(maybeProblem, ({ username }) => username === user.username),
                ({ label }) => label,
              )}
            />
            {actionsOf(user, maybeUserTeams)}
          </Row>
        );
      })}
      {isOwner && <AddUser organization={organization} maybeTeams={Option.map(maybeTeamsData, ({ teams }) => teams)} />}
    </>
  );
}

function AddUser({
  organization,
  maybeTeams,
}: {
  readonly organization: Organization;
  readonly maybeTeams: Option.Option<ReadonlyArray<OrganizationTeamSummary>>;
}) {
  const [username, setUsername] = useState("");
  const [role, setRole] = useState<Role>("member");
  const [maybeSelectedTeams, setSelectedTeams] = useState(Option.none<ReadonlyArray<string>>());
  const [adding, setAdding] = useState(false);
  const [maybeProblem, setProblem] = useState(Option.none<string>());
  useHoldRestart("form", adding || username !== "");

  const chosenTeams: ReadonlyArray<string> = Option.match(maybeTeams, {
    onNone: (): ReadonlyArray<string> => [],
    onSome: (teams) => Option.getOrElse(maybeSelectedTeams, () => defaultTeamsForNewUser(teams)),
  });

  const submit = async () => {
    setAdding(true);
    setProblem(Option.none());
    try {
      const assignedRole = Option.isSome(maybeTeams) ? derivedServerRole(chosenTeams) : role;
      const maybeAdded = await addUser({ name: organization.name, username: username.trim(), role: assignedRole });
      if (Option.isSome(maybeTeams) && Option.isSome(maybeAdded)) {
        await setMemberTeams({ organization, account: maybeAdded.value.accountId, teams: chosenTeams });
      }
      setUsername("");
      setSelectedTeams(Option.none());
    } catch (cause) {
      setProblem(formatProblem(cause, "Couldn’t add this user."));
    }
    setAdding(false);
  };

  return (
    <YStack role="group" aria-label="Add user">
      <Field name="Username">
        <TextField aria-label="Username" value={username} onChangeText={setUsername} autoCapitalize="none" maxLength={80} />
      </Field>
      {Option.match(maybeTeams, {
        onNone: () => (
          <Field name="Role">
            <Segmented name="Role" options={ROLES} chosen={role} onChoose={setRole} />
          </Field>
        ),
        onSome: (teams) => (
          <Field name="Teams">
            <YStack role="group" aria-label="Teams" borderTopWidth={1} borderColor="line-color">
              {teams.map((team) => (
                <CheckboxRow
                  key={team.name}
                  name={team.name}
                  maybeDetail={Option.none()}
                  maybeNote={Option.none()}
                  maybeBadge={Option.none()}
                  checked={chosenTeams.includes(team.name)}
                  disabled={adding}
                  onPress={() => setSelectedTeams(Option.some(toggleTeamSelection(chosenTeams, team.name)))}
                />
              ))}
            </YStack>
          </Field>
        ),
      })}
      <YStack mx="4" my="4" items="stretch">
        {adding ? (
          <Spinner color="color" />
        ) : (
          <PageButton
            emphasis="primary"
            onPress={() => {
              submit().catch(ignore);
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
