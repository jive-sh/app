import { Array as Arr, Option } from "effect";
import { useState } from "react";
import { Linking, Platform } from "react-native";
import { useHoldRestart } from "../appUpdate";
import { clipboard } from "../clipboard";
import { ignore } from "../ignore";
import { dataOf } from "../liveQueries";
import {
  formatRepositorySlug,
  githubActionsUrl,
  githubRepositoryUrl,
  isMissingSshKeyFunction,
  organizationRepositoryOf,
  useOrganizationSshPublicKey,
} from "../organizationSettingsData";
import { isLastAdminError, removeMemberTeams, useOrganizationTeams } from "../organizationTeamsData";
import { removeUser, useOrganizationUsers } from "../organizationUsersData";
import { formatFailure, formatProblem, userError } from "../problem";
import { removeOrganization } from "../session";
import { Actions, PageButton, SmallButton, Text, Value } from "../theme/components";
import { drawSome, RowProblem } from "../theme/drawSome";
import { Dim, Fact, Row, RowName, RowTop, Tag } from "../theme/rows";
import { MONO_FAMILY, OUTLINE, RADIUS_CONTROL, WEIGHT_STRONG } from "../theme/shape";
import { Spinner, YStack } from "../theme/tamagui";
import { UNKNOWN } from "./deviceTexts";
import type { OrganizationTabProps } from "./organizationTabs";

const HOSTING_LABELS = { managed: "Managed", selfHosted: "Self-hosted" } as const;

const ExternalLink = ({ href, label, onOpenError }: { readonly href: string; readonly label: string; readonly onOpenError: (message: string) => void }) => {
  if (Platform.OS === "web") {
    return (
      <Value self="flex-start" render={<a href={href} target="_blank" rel="noopener noreferrer" />} textDecorationLine="underline">
        {label}
      </Value>
    );
  }
  return (
    <Value
      role="link"
      tabIndex={0}
      cursor="pointer"
      self="flex-start"
      textDecorationLine="underline"
      onPress={() => {
        Linking.openURL(href).then(
          () => {},
          () => onOpenError(userError(`Couldn’t open ${label}.`, "Your device couldn’t open the link in a browser.", `Open ${href} manually in your browser.`)),
        );
      }}
    >
      {label}
    </Value>
  );
};

/**
 * Organization Settings: pre-deployed awaiting-deployment banner (when `awaitingFirstDeploy === true`),
 * Repository, Convex Hosting and Server URL, Organization SSH key with copy button, and Leave / Remove organization.
 */
export function OrganizationSettings({ organization, onLeft }: OrganizationTabProps) {
  const [copiedSshKey, setCopiedSshKey] = useState(false);
  const [maybeSshCopyProblem, setSshCopyProblem] = useState(Option.none<string>());
  const [maybeLinkProblem, setLinkProblem] = useState(Option.none<string>());
  const [confirming, setConfirming] = useState<"none" | "leave" | "remove">("none");
  const [working, setWorking] = useState(false);
  const [maybeActionProblem, setActionProblem] = useState(Option.none<string>());
  useHoldRestart("form", working || confirming !== "none");

  const maybeRepo = organizationRepositoryOf(organization);
  const maybeRepoSlug = Option.map(maybeRepo, formatRepositorySlug);
  const maybeRepoUrl = Option.flatMap(maybeRepo, githubRepositoryUrl);
  const maybeActionsUrl = Option.flatMap(maybeRepo, githubActionsUrl);
  const maybeServer = Option.fromUndefinedOr(organization.convexServer);
  const hasServer = Option.isSome(maybeServer);
  const isSelfHosted = Option.exists(maybeServer, ({ hosting }) => hosting === "selfHosted");
  const canReadOrgServer = !organization.awaitingFirstDeploy && hasServer;

  const sshKeyRead = useOrganizationSshPublicKey({ organization, enabled: canReadOrgServer });
  const usersRead = useOrganizationUsers(organization.name);
  const teamsRead = useOrganizationTeams(organization, canReadOrgServer);

  const maybeUsers = dataOf(usersRead);
  const maybeSelf = Option.flatMap(maybeUsers, ({ users }) => Arr.findFirst(users, ({ you }) => you));
  const isOwner = Option.exists(maybeUsers, ({ role }) => role === "owner");
  const ownerCount = Option.match(maybeUsers, {
    onNone: () => 0,
    onSome: ({ users }) => users.filter(({ role }) => role === "owner").length,
  });
  const canLeaveNow = isOwner && ownerCount > 1 && Option.isSome(maybeSelf);
  const isSoleOwner = isOwner && ownerCount === 1;
  const maybeTeamsData = Option.filter(dataOf(teamsRead), ({ teams }) => teams.length > 0);

  const copySshKey = (publicKey: string) => {
    setSshCopyProblem(Option.none());
    clipboard.write(publicKey).then(
      () => setCopiedSshKey(true),
      () =>
        setSshCopyProblem(
          Option.some(
            userError("Couldn’t copy the SSH public key.", "Your device blocked clipboard access.", "Select and copy the public key shown above manually."),
          ),
        ),
    );
  };

  const leaveOrganization = async () => {
    if (Option.isNone(maybeSelf) || working) return;
    const self = maybeSelf.value;
    setWorking(true);
    setActionProblem(Option.none());
    try {
      if (canReadOrgServer && Option.isSome(maybeTeamsData) && Option.isSome(self.maybeAccountId)) {
        try {
          await removeMemberTeams({ organization, account: self.maybeAccountId.value });
        } catch (cause) {
          if (isLastAdminError(cause)) throw cause;
        }
      }
      await removeUser({ name: organization.name, username: self.username });
      await onLeft();
    } catch (cause) {
      setActionProblem(formatProblem(cause, "Couldn’t leave this organization."));
      setConfirming("none");
    } finally {
      setWorking(false);
    }
  };

  const confirmRemoveOrganization = async () => {
    if (working) return;
    setWorking(true);
    setActionProblem(Option.none());
    try {
      await removeOrganization(organization.name);
      await onLeft();
    } catch (cause) {
      setActionProblem(formatProblem(cause, "Couldn’t remove this organization."));
      setConfirming("none");
    } finally {
      setWorking(false);
    }
  };

  return (
    <YStack>
      {organization.awaitingFirstDeploy && (
        <YStack px="4" py="3" borderBottomWidth={1} borderColor="line-color">
          <YStack
            role="status"
            aria-label="Deployment status"
            {...OUTLINE}
            borderColor="border-color"
            bg="strip-background"
            rounded={RADIUS_CONTROL}
            p="3"
            gap="2"
          >
            <RowTop justify="space-between">
              <RowName fontSize={16}>
                {Option.match(maybeRepoSlug, {
                  onNone: () => "Awaiting first deployment",
                  onSome: (slug) => `Awaiting deployment from ${slug}`,
                })}
              </RowName>
              <Tag>⏳ Pending</Tag>
            </RowTop>
            <Dim fontSize={14}>
              {Option.match(maybeRepoSlug, {
                onNone: () => "The starter package was committed. This organization activates automatically when its first CI deploy finishes.",
                onSome: (slug) => `The starter package was committed to ${slug}. This organization activates automatically when its first CI deploy finishes.`,
              })}
            </Dim>
            {drawSome(maybeActionsUrl, (actionsUrl) => (
              <ExternalLink href={actionsUrl} label="Open GitHub Actions" onOpenError={(message) => setLinkProblem(Option.some(message))} />
            ))}
            <RowProblem maybeProblem={maybeLinkProblem} />
          </YStack>
        </YStack>
      )}

      <Fact name="Repository">
        {Option.match(maybeRepoSlug, {
          onNone: () => <Value fontSize={15}>{UNKNOWN}</Value>,
          onSome: (slug) =>
            Option.match(maybeRepoUrl, {
              onNone: () => <Value fontSize={15}>{slug}</Value>,
              onSome: (href) => <ExternalLink href={href} label={slug} onOpenError={(message) => setLinkProblem(Option.some(message))} />,
            }),
        })}
      </Fact>

      <Fact name="Convex Hosting">
        <Value fontSize={15}>
          {Option.match(maybeServer, {
            onNone: () => "None",
            onSome: ({ hosting }) => HOSTING_LABELS[hosting],
          })}
        </Value>
      </Fact>

      {drawSome(maybeServer, (server) => (
        <Fact name="Server">
          <Text fontFamily={MONO_FAMILY} fontSize={13} {...(Platform.OS === "web" ? { style: { wordBreak: "break-all" } } : {})}>
            {server.url}
          </Text>
        </Fact>
      ))}

      <Fact name="SSH key">
        {organization.awaitingFirstDeploy ? (
          <Dim fontSize={14}>Available after the first deploy completes.</Dim>
        ) : !hasServer ? (
          <Dim fontSize={14}>No Convex server configured.</Dim>
        ) : sshKeyRead._tag === "Loading" ? (
          <Spinner color="color" self="flex-start" />
        ) : sshKeyRead._tag === "Failed" ? (
          <Dim fontSize={14}>
            {isMissingSshKeyFunction(sshKeyRead.error)
              ? "Not supported by this organization’s server yet."
              : formatFailure(sshKeyRead.error, "Couldn’t load the organization SSH key.")}
          </Dim>
        ) : (
          Option.match(sshKeyRead.data, {
            onNone: () => <Dim fontSize={14}>Not initialized yet.</Dim>,
            onSome: (publicKey) => (
              <YStack gap="2" minW={0}>
                <Text fontFamily={MONO_FAMILY} fontSize={13} {...(Platform.OS === "web" ? { style: { wordBreak: "break-all" } } : {})}>
                  {publicKey}
                </Text>
                <Actions>
                  <SmallButton
                    emphasis="secondary"
                    aria-label="Copy SSH key"
                    onPress={() => {
                      copySshKey(publicKey);
                    }}
                  >
                    {copiedSshKey ? "Copied" : "Copy"}
                  </SmallButton>
                </Actions>
                <RowProblem maybeProblem={maybeSshCopyProblem} />
              </YStack>
            ),
          })
        )}
      </Fact>

      <Row role="group" aria-label="Organization membership actions" borderBottomWidth={0} gap="3" py="4">
        <RowProblem maybeProblem={maybeActionProblem} />
        {usersRead._tag === "Loading" ? (
          <Spinner color="color" self="flex-start" />
        ) : working ? (
          <Spinner color="color" self="flex-start" />
        ) : confirming === "leave" ? (
          <YStack gap="2">
            <Text fontSize={14} fontWeight={WEIGHT_STRONG}>
              {`Leave ${organization.name}?`}
            </Text>
            <Dim fontSize={14}>You will lose access to this organization until an owner adds you again.</Dim>
            <PageButton
              emphasis="danger"
              aria-label="Confirm leave organization"
              onPress={() => {
                leaveOrganization().catch(ignore);
              }}
            >
              Leave organization
            </PageButton>
            <PageButton emphasis="secondary" onPress={() => setConfirming("none")}>
              Cancel
            </PageButton>
          </YStack>
        ) : confirming === "remove" ? (
          <YStack gap="2">
            <Text fontSize={14} fontWeight={WEIGHT_STRONG}>
              {`Remove ${organization.name}?`}
            </Text>
            <Dim fontSize={14}>This removes the self-hosted organization and its saved server credentials from Jive.</Dim>
            <PageButton
              emphasis="danger"
              aria-label="Confirm remove organization"
              onPress={() => {
                confirmRemoveOrganization().catch(ignore);
              }}
            >
              Remove organization
            </PageButton>
            <PageButton emphasis="secondary" onPress={() => setConfirming("none")}>
              Cancel
            </PageButton>
          </YStack>
        ) : (
          <YStack gap="2">
            {canLeaveNow && (
              <PageButton
                emphasis="danger"
                onPress={() => {
                  setActionProblem(Option.none());
                  setConfirming("leave");
                }}
              >
                Leave organization
              </PageButton>
            )}
            {isSoleOwner && (
              <YStack gap="1">
                <PageButton emphasis="secondary" disabled onPress={() => {}}>
                  Leave organization
                </PageButton>
                <Dim fontSize={13}>Add another owner in Teams before leaving this organization.</Dim>
              </YStack>
            )}
            {Option.isSome(maybeUsers) && !isOwner && <Dim fontSize={14}>Ask an organization owner to remove you from this organization in Teams.</Dim>}
            {isOwner && isSelfHosted && (
              <PageButton
                emphasis="danger"
                onPress={() => {
                  setActionProblem(Option.none());
                  setConfirming("remove");
                }}
              >
                Remove organization
              </PageButton>
            )}
          </YStack>
        )}
      </Row>
    </YStack>
  );
}
