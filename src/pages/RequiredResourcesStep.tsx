import { api } from "@jive-sh/server-client";
import { useEffect, useRef, useState } from "react";
import { useLiveQuery, useLiveSession } from "../liveQueries";
import { signsInHere, useOrganizationConnectorGroups, type Connector } from "../organizationConnectorsData";
import { organizationServers } from "../server";
import type { Organization } from "../session";
import { useOrganizationUsers } from "../organizationUsersData";
import { failureOf } from "../problem";
import { asksForRequiredResource } from "../connectorResources";
import { connectionOf } from "../connectorSignIn";
import { chooseRequiredResource, listRequiredResourceChoices, type RequiredResource, type RequiredResourceChoice } from "../requiredResources";
import { ActionButton, Actions, ErrorText } from "../theme/components";
import { Dim, RowName } from "../theme/rows";
import { Spinner, YStack } from "../theme/tamagui";
import { ConnectorConnection } from "./ConnectorConnection";
import { SelfHostedRepositorySetup } from "./SelfHostedRepositorySetup";
import { ConnectorField } from "./ConnectorField";

type OrganizationServer = Pick<Organization, "name" | "convexServer">;
type DeviceConnector = Connector & { readonly connect: NonNullable<Connector["connect"]> };

type Step =
  | { readonly status: "choosingConnector"; readonly resource: RequiredResource }
  | { readonly status: "connecting"; readonly resource: RequiredResource; readonly connector: DeviceConnector }
  | { readonly status: "choosingInstance"; readonly resource: RequiredResource; readonly connection: string; readonly choices: ReadonlyArray<RequiredResourceChoice> }
  | { readonly status: "listing"; readonly resource: RequiredResource; readonly mount: string; readonly connection: string }
  | { readonly status: "recording" };

/**
 * After "+ New" creates the organization: each resource every organization requires, one at a time (today its
 * infrastructure repository). The owner chooses a connector that provides it, connects through it, and picks what that
 * connection reaches on the organization's own server. Jive records the verified choice. When none is left, the new
 * organization's page opens.
 */
export function RequiredResourcesStep({ organization, onDone }: { readonly organization: OrganizationServer; readonly onDone: () => Promise<void> }) {
  const [attempt, retry] = useState(0);
  if (organization.convexServer?.hosting === "selfHosted") return <SelfHostedRepositorySetup key={organization.name} name={organization.name} onDone={onDone} />;
  return <ResourceSelection key={JSON.stringify([organization.name, organization.convexServer?.url, attempt])}
    organization={organization} onDone={onDone} retry={() => retry(attempt + 1)} />;
}

function ResourceSelection({ organization, onDone, retry }: {
  readonly organization: OrganizationServer;
  readonly onDone: () => Promise<void>;
  readonly retry: () => void;
}) {
  const token = useLiveSession();
  const query = useLiveQuery(api.organizations.requiredResources, token === undefined ? "skip" : { sessionToken: token, name: organization.name });
  const open = query.status === "success" ? query.data.find(({ chosen }) => !chosen) : undefined;
  const groups = useOrganizationConnectorGroups({ organization, enabled: open !== undefined });
  const checking = open !== undefined && groups.status === "pending";
  const [timedOut, setTimedOut] = useState(false);
  useEffect(() => {
    if (!checking) { setTimedOut(false); return; }
    const timer = setTimeout(() => setTimedOut(true), 10_000);
    return () => clearTimeout(timer);
  }, [checking]);
  const [working, setWorking] = useState<Step | undefined>();
  const [problem, setProblem] = useState<string>();
  const [chosenConnector, setChosenConnector] = useState<string>();
  const [chosenAccount, setChosenAccount] = useState<string>();
  const [chosenInstance, setChosenInstance] = useState<string>();
  const allChosen = query.status === "success" && open === undefined;
  useEffect(() => { if (allChosen) void onDone(); }, [allChosen]);
  const step: Step | { readonly status: "loading" } = working !== undefined ? working
    : open !== undefined ? { status: "choosingConnector", resource: open } : { status: "loading" };
  const shownProblem = problem ?? (query.status === "error" ? failureOf(query.error) : groups.status === "error" ? failureOf(groups.error) : undefined);

  const connected = async (resource: RequiredResource, mount: string, connectionId: string) => {
    setWorking({ status: "listing", resource, mount, connection: connectionId });
    setProblem(undefined);
    const connection = connectionOf({ mount, connectionId });
    if (connection === undefined) return setProblem("Not allowed");
    const listed = await listRequiredResourceChoices({ organization, resource: resource.name, connection: connectionId }).catch((cause) => ({ status: "refused" as const, reason: failureOf(cause) }));
    if (listed.status === "refused") return setProblem(listed.reason);
    setChosenInstance(undefined);
    setWorking({ status: "choosingInstance", resource, connection: connectionId, choices: listed.repositories });
  };

  const recording = useRef(false);
  const record = async (input: { readonly resource: RequiredResource; readonly connection: string; readonly instance: string }) => {
    if (recording.current) return;
    recording.current = true;
    const previous = working;
    setProblem(undefined);
    setWorking({ status: "recording" });
    const answer = await chooseRequiredResource({ organization: organization.name, resource: input.resource.name, connection: input.connection, instance: input.instance })
      .catch((cause) => ({ status: "refused" as const, reason: failureOf(cause) }));
    recording.current = false;
    setProblem(answer.status === "refused" ? answer.reason : undefined);
    setWorking(answer.status === "refused" ? previous : undefined);
  };

  const error = shownProblem === undefined ? null : <ErrorText mt="0" text="left">{shownProblem}</ErrorText>;

  const retryButton = <ActionButton emphasis="secondary" size="small" onPress={retry}>Retry</ActionButton>;
  if (step.status === "listing") return <YStack gap="3">
    {problem === undefined ? <Spinner color="color" /> : <>{error}<Actions>
      <ActionButton emphasis="primary" size="small" onPress={() => void connected(step.resource, step.mount, step.connection)}>Retry</ActionButton>
      <ActionButton emphasis="secondary" size="small" onPress={retry}>Back</ActionButton>
    </Actions></>}
  </YStack>;
  if (step.status === "loading" && query.status === "error") return <YStack>{error}{retryButton}</YStack>;
  if (step.status === "loading" || step.status === "recording") return <YStack gap="3"><Spinner color="color" self="flex-start" />{error}</YStack>;
  if (step.status === "choosingConnector") {
    const { resource } = step;
    const connectors = groups.status === "success"
      ? (groups.data.categories.find(({ kind }) => kind === resource.provider)?.connectors ?? [])
        .filter(signsInHere).filter(({ offers }) => offers.some(({ provider, resourceType }) => provider === resource.provider && resourceType === resource.type))
      : [];
    const only = connectors.length === 1 ? connectors[0]?.mount : undefined;
    const connector = connectors.find(({ mount }) => mount === (chosenConnector ?? only));
    const connectedAccounts = connector?.connections.filter(({ enabled }) => enabled.some(
      ({ provider, resourceType }) => provider === resource.provider && resourceType === resource.type,
    )) ?? [];
    const account = connectedAccounts.find(({ connectionId }) => connectionId === chosenAccount)
      ?? (connectedAccounts.length === 1 ? connectedAccounts[0] : undefined);
    if (groups.status !== "success" || !groups.data.canConnect || connectors.length === 0) return <YStack gap="3">
      <RowName>{resource.label}</RowName>
      {groups.status === "pending" && !timedOut ? <Dim>Checking organization connectors…</Dim>
        : <Dim>{groups.status === "success" && !groups.data.canConnect ? "Owners only" : "Organization connector unavailable"}</Dim>}
      {error}<ActionButton emphasis="secondary" size="small" onPress={() => {
        const url = organization.convexServer?.url;
        if (url !== undefined) organizationServers.refreshAuth({ organization: organization.name, url });
        retry();
      }}>Retry</ActionButton>
    </YStack>;
    return <YStack gap="3">
      <RowName>{resource.label}</RowName>
      <ConnectorField name="Connector" value={connector?.name ?? "Choose a connector"} selected={connector?.mount}
        options={connectors.map(({ mount, name }) => ({ key: mount, label: name }))} onChoose={(mount) => { setChosenConnector(mount); setChosenAccount(undefined); }} />
      {connectedAccounts.length > 1 ? <ConnectorField name="Connected account" value={account?.accountName ?? "Choose an account"}
        selected={account?.connectionId} options={connectedAccounts.map((item) => ({ key: item.connectionId, label: item.accountName ?? item.connectionId }))}
        onChoose={setChosenAccount} /> : null}
      <Actions>
        <ActionButton emphasis="primary" size="small" disabled={connector === undefined || (connectedAccounts.length > 1 && account === undefined)}
          onPress={() => {
            if (connector === undefined) return;
            setProblem(undefined);
            if (account === undefined) setWorking({ status: "connecting", resource, connector });
            else void connected(resource, connector.mount, account.connectionId);
          }}>{connector !== undefined && connectedAccounts.length === 0 ? `Connect ${connector.name}` : "Continue"}</ActionButton>
      </Actions>
      {error}
    </YStack>;
  }
  if (step.status === "connecting") {
    const { resource, connector } = step;
    return <YStack gap="3">
      <ConnectorConnection organization={organization} mount={connector.mount} name={connector.name} declaration={connector.connect}
        requested={[{ provider: resource.provider, resourceType: resource.type }]} fields={null} cancelLabel="Back" startAtOnce={connector.connect.inputs.length === 0}
        onConnected={(connectionId) => void connected(resource, connector.mount, connectionId)}
        onCancel={() => setWorking({ status: "choosingConnector", resource })} />
      {error}
    </YStack>;
  }
  const { resource, connection, choices } = step;
  const instance = choices.find(({ id }) => id === chosenInstance);
  return <YStack gap="3">
    <RowName>{resource.label}</RowName>
    <ConnectorField name="Repository" value={instance?.name ?? (choices.length === 0 ? "None" : "Choose a repository")} selected={chosenInstance}
      options={choices.map(({ id, name }) => ({ key: id, label: name }))} onChoose={setChosenInstance} />
    <Actions>
      <ActionButton emphasis="primary" size="small" disabled={instance === undefined}
        onPress={() => { if (instance !== undefined) void record({ resource, connection, instance: instance.id }); }}>Choose</ActionButton>
    </Actions>
    <Actions><ActionButton emphasis="secondary" size="small" onPress={retry}>Back</ActionButton></Actions>
    {error}
  </YStack>;
}

/**
 * On an organization's page, for an organization made before it had to choose them (or left mid-way): the same step,
 * shown to an owner while a required resource is unchosen (`asksForRequiredResource`), gone once all are chosen.
 */
export function RequiredResourcesAsk({ organization }: { readonly organization: OrganizationServer }) {
  const token = useLiveSession();
  const users = useOrganizationUsers(organization.name);
  const required = useLiveQuery(api.organizations.requiredResources, token === undefined ? "skip" : { sessionToken: token, name: organization.name });
  if (users.status !== "success" || required.status !== "success") return null;
  if (!asksForRequiredResource({ role: users.data.role, resources: required.data })) return null;
  return <YStack role="group" aria-label="Required resources" mb="4"><RequiredResourcesStep organization={organization} onDone={async () => {}} /></YStack>;
}
