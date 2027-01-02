import { Option } from "effect";
import { useState } from "react";
import { useHoldRestart } from "../appUpdate";
import { reconnectToOrganization } from "../convex";
import { ignore } from "../ignore";
import {
  defaultTeamsForNewUser,
  derivedServerRole,
  isLastAdminError,
  OrganizationTeamsViewState,
  organizationTeamsViewState,
  removeMemberTeams,
  setMemberTeams,
  teamsForAccount,
  toggleTeamSelection,
  useOrganizationTeams,
  type OrganizationTeamMembershipsState,
} from "../organizationTeamsData";
import { addUser, removeUser, setUserRole, useOrganizationUsers, type OrganizationUser, type Role } from "../organizationUsersData";
import { formatFailure, formatProblem } from "../problem";
import type { Organization } from "../session";
import { ErrorText, PageButton, SmallButton, Text, TextField } from "../theme/components";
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

/** Users: who is in the organization and which teams (or legacy role on confirmed older servers) they belong to. */
export function OrganizationUsers(props: OrganizationTabProps) {
  const [retryCount, setRetryCount] = useState(0);
  const retryTeams = () => {
    reconnectToOrganization(props.organization);
    setRetryCount((count) => count + 1);
  };
  return <OrganizationUsersView key={retryCount} {...props} onRetryTeams={retryTeams} />;
}

function OrganizationUsersView({
  organization,
  onLeft,
  onRetryTeams,
}: OrganizationTabProps & {
  readonly onRetryTeams: () => void;
}) {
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
  const teamsState = organizationTeamsViewState(teamsQuery);
  const hasOrgServer = Option.isSome(Option.fromUndefinedOr(organization.convexServer));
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
  const ownerCount = users.users.filter(({ role }) => role === "owner").length;
  const canRemoveUser = (user: OrganizationUser) => isOwner && !(user.role === "owner" && ownerCount === 1);
  const canEditUserTeams = (user: OrganizationUser, data: OrganizationTeamMembershipsState) =>
    data.teams.length > 0 && data.canManage && Option.isSome(user.maybeAccountId);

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
    if (teamsState._tag === "Ready" && Option.isSome(user.maybeAccountId)) {
      try {
        await removeMemberTeams({ organization, account: user.maybeAccountId.value });
      } catch (cause) {
        if (isLastAdminError(cause)) throw cause;
      }
    }
    await removeUser({ name, username: user.username });
  };

  const userTeamsOf = (user: OrganizationUser, data: OrganizationTeamMembershipsState): ReadonlyArray<string> =>
    data.teams.length === 0 ? [] : teamsForAccount(data.memberships, user.maybeAccountId, user.role);

  /** What the signed-in account can do with a user. An organization keeps its last owner / admin. */
  const actionsOf = (user: OrganizationUser) => {
    const { username, role, you } = user;
    if (Option.contains(maybeWorking, username)) return <Spinner color="color" self="flex-start" />;
    if (Option.contains(maybeRemoving, username) && (teamsState._tag === "Ready" || teamsState._tag === "Legacy"))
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
    return OrganizationTeamsViewState.$match(teamsState, {
      Pending: () => <></>,
      Failed: () => <></>,
      Ready: ({ data }) => {
        const userTeams = userTeamsOf(user, data);
        const maybeEditingUser = Option.filter(maybeEditing, (entry) => entry.username === username);
        if (canEditUserTeams(user, data) && Option.isSome(maybeEditingUser)) {
          const editing = maybeEditingUser.value;
          return (
            <>
              <YStack role="group" aria-label={`Teams for ${username}`} borderTopWidth={1} borderColor="line-color">
                {data.teams.map((team) => (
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
        if (!canEditUserTeams(user, data) && !canRemoveUser(user)) return <></>;
        return (
          <RowActions>
            {canEditUserTeams(user, data) && (
              <RowAction
                aria-label={`Edit teams for ${username}`}
                onPress={() => {
                  setRemoving(Option.none());
                  setProblem(Option.none());
                  setEditing(Option.some({ username, teams: userTeams }));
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
      },
      Legacy: () => {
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
      },
    });
  };

  const teamsStatusBanner = OrganizationTeamsViewState.$match(teamsState, {
    Pending: () => (
      <Row role="status" aria-label="Teams status">
        <XStack items="center" gap="2">
          <Spinner color="color" />
          <Dim>Loading organization teams…</Dim>
        </XStack>
      </Row>
    ),
    Failed: ({ error }) => (
      <Row role="alert" aria-label="Teams error">
        <ErrorText mt="0" text="left">
          {formatFailure(error, "Couldn’t load organization teams.")}
        </ErrorText>
        {hasOrgServer && (
          <XStack pt="1">
            <SmallButton emphasis="secondary" onPress={onRetryTeams}>
              Retry
            </SmallButton>
          </XStack>
        )}
      </Row>
    ),
    Ready: ({ data, isSaved }) =>
      isSaved || data.teams.length === 0 ? (
        <Row role="status" aria-label="Teams status">
          {isSaved && <Dim>Showing saved teams until this organization’s server responds.</Dim>}
          {data.teams.length === 0 && <Dim>No teams are configured in this organization yet.</Dim>}
        </Row>
      ) : (
        <></>
      ),
    Legacy: () => <></>,
  });

  const badgeOf = (user: OrganizationUser) =>
    OrganizationTeamsViewState.$match(teamsState, {
      Pending: () => <></>,
      Failed: () => <></>,
      Legacy: () => <Text fontSize={14}>{labelOf(user.role)}</Text>,
      Ready: ({ data }) => {
        const userTeams = userTeamsOf(user, data);
        return userTeams.length > 0 ? (
          <XStack flexWrap="wrap" gap="1-5" justify="flex-end">
            {userTeams.map((team) => (
              <Tag key={team}>{team}</Tag>
            ))}
          </XStack>
        ) : (
          <Dim>No teams</Dim>
        );
      },
    });

  return (
    <>
      {teamsStatusBanner}
      {users.users.map((user) => (
        <Row key={user.username} role="group" aria-label={`User ${user.username}`}>
          <RowTop>
            <RowName>{user.username}</RowName>
            {user.you && <Tag>You</Tag>}
            <YStack grow={1} />
            {badgeOf(user)}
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
      {isOwner && <AddUser organization={organization} teamsState={teamsState} hasOrgServer={hasOrgServer} />}
    </>
  );
}

function AddUser({
  organization,
  teamsState,
  hasOrgServer,
}: {
  readonly organization: Organization;
  readonly teamsState: OrganizationTeamsViewState;
  readonly hasOrgServer: boolean;
}) {
  const [username, setUsername] = useState("");
  const [role, setRole] = useState<Role>("member");
  const [maybeSelectedTeams, setSelectedTeams] = useState(Option.none<ReadonlyArray<string>>());
  const [adding, setAdding] = useState(false);
  const [maybeProblem, setProblem] = useState(Option.none<string>());
  useHoldRestart("form", adding || username !== "");

  const canSubmit = teamsState._tag === "Legacy" || teamsState._tag === "Ready";
  const chosenTeamsOf = (data: OrganizationTeamMembershipsState): ReadonlyArray<string> => {
    if (!data.canManage || data.teams.length === 0) return [];
    const declared = new Set(data.teams.map(({ name }) => name));
    return Option.match(maybeSelectedTeams, {
      onNone: () => defaultTeamsForNewUser(data.teams),
      onSome: (selected) => selected.filter((team) => declared.has(team)),
    });
  };

  const submit = async () => {
    if (teamsState._tag === "Pending" || teamsState._tag === "Failed") return;
    setAdding(true);
    setProblem(Option.none());
    try {
      if (teamsState._tag === "Legacy") {
        await addUser({ name: organization.name, username: username.trim(), role });
      } else {
        const chosenTeams = chosenTeamsOf(teamsState.data);
        const canAssignTeams = teamsState.data.canManage && teamsState.data.teams.length > 0;
        const assignedRole = canAssignTeams ? derivedServerRole(chosenTeams) : "member";
        const maybeAdded = await addUser({ name: organization.name, username: username.trim(), role: assignedRole });
        if (canAssignTeams && Option.isSome(maybeAdded)) {
          await setMemberTeams({ organization, account: maybeAdded.value.accountId, teams: chosenTeams });
        }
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
      {OrganizationTeamsViewState.$match(teamsState, {
        Legacy: () => (
          <Field name="Role">
            <Segmented name="Role" options={ROLES} chosen={role} onChoose={setRole} />
          </Field>
        ),
        Pending: () => (
          <Field name="Teams">
            <XStack items="center" gap="2">
              <Spinner color="color" />
              <Dim>Loading teams…</Dim>
            </XStack>
          </Field>
        ),
        Failed: () => (
          <Field name="Teams">
            <Dim>
              {hasOrgServer ? "Teams couldn’t be loaded. Retry above before adding a user." : "Connect a server for this organization before adding a user."}
            </Dim>
          </Field>
        ),
        Ready: ({ data }) => {
          const chosenTeams = chosenTeamsOf(data);
          return (
            <Field name="Teams">
              {data.teams.length === 0 ? (
                <Dim>No teams are configured in this organization yet. New users are added without teams.</Dim>
              ) : !data.canManage ? (
                <Dim>Only organization admins can assign teams. New users are added without teams.</Dim>
              ) : (
                <YStack role="group" aria-label="Teams" borderTopWidth={1} borderColor="line-color">
                  {data.teams.map((team) => (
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
              )}
            </Field>
          );
        },
      })}
      <YStack mx="4" my="4" items="stretch">
        {adding ? (
          <Spinner color="color" />
        ) : (
          <PageButton
            emphasis="primary"
            {...(!canSubmit ? { disabled: true } : {})}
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
