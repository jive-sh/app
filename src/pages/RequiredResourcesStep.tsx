import { api } from "@jive-sh/server-client";
import { Array as Arr, Option, pipe } from "effect";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { dataOf, hasData, useLiveQuery, useSessionToken, whenSignedIn } from "../liveQueries";
import { getSignInHere, useOrganizationConnectorGroups, type Connector, type ConnectorAccount } from "../organizationConnectorsData";
import { reconnectToOrganization } from "../convex";
import type { Organization } from "../session";
import { useOrganizationUsers } from "../organizationUsersData";
import { formatFailure, userError } from "../problem";
import { asksForRequiredResource, type RequestedResource } from "../connectorResources";
import { getConnectionOf, type ConnectorConnectDeclaration } from "../connectorSignIn";
import { chooseRequiredResource, listRequiredResourceChoices, type RequiredResource, type RequiredResourceChoice } from "../requiredResources";
import { Actions, SmallButton } from "../theme/components";
import { RowProblem } from "../theme/drawSome";
import { Dim, RowName } from "../theme/rows";
import { Spinner, YStack } from "../theme/tamagui";
import { ConnectorSignIn } from "./ConnectorConnection";
import { ChoiceField } from "./ConnectorField";

type OrganizationServer = Pick<Organization, "name" | "convexServer">;
/** A connector the app can sign in to. */
interface DeviceConnector extends Connector {
  readonly declaration: ConnectorConnectDeclaration;
}
const deviceConnectorOf = (connector: Connector): ReadonlyArray<DeviceConnector> =>
  Option.toArray(Option.map(getSignInHere(connector), (declaration) => ({ ...connector, declaration })));

type Step =
  | { readonly status: "loading" }
  | { readonly status: "choosingConnector"; readonly resource: RequiredResource }
  | { readonly status: "connecting"; readonly resource: RequiredResource; readonly connector: DeviceConnector }
  | {
      readonly status: "choosingInstance";
      readonly resource: RequiredResource;
      readonly connection: string;
      readonly choices: ReadonlyArray<RequiredResourceChoice>;
    }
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
  const url = Option.match(Option.fromUndefinedOr(organization.convexServer), { onNone: () => "none", onSome: (server) => server.url });
  return (
    <ResourceSelection key={JSON.stringify([organization.name, url, attempt])} organization={organization} onDone={onDone} retry={() => retry(attempt + 1)} />
  );
}

const refusedBy = (whatFailed: string) => (cause: unknown) => ({ status: "refused" as const, reason: formatFailure(cause, whatFailed) });

function ResourceSelection({
  organization,
  onDone,
  retry,
}: {
  readonly organization: OrganizationServer;
  readonly onDone: () => Promise<void>;
  readonly retry: () => void;
}) {
  const query = useLiveQuery(
    api.organizations.requiredResources,
    whenSignedIn(useSessionToken(), (sessionToken) => ({ sessionToken, name: organization.name })),
  );
  const maybeOpen = Option.flatMap(
    dataOf(query),
    Arr.findFirst(({ chosen }) => !chosen),
  );
  const isOpen = Option.isSome(maybeOpen);
  const groups = useOrganizationConnectorGroups({ organization, enabled: isOpen });
  const checking = isOpen && groups._tag === "Loading";
  const [timedOut, setTimedOut] = useState(false);
  useEffect(() => {
    if (!checking) {
      setTimedOut(false);
      return () => {};
    }
    const timer = setTimeout(() => setTimedOut(true), 10_000);
    return () => clearTimeout(timer);
  }, [checking]);
  /** What the owner is doing with the open resource, none before they begin. */
  const [maybeWorking, setWorking] = useState(Option.none<Step>());
  const [maybeProblem, setProblem] = useState(Option.none<string>());
  const [maybeChosenConnector, setChosenConnector] = useState(Option.none<string>());
  const [maybeChosenAccount, setChosenAccount] = useState(Option.none<string>());
  const [maybeChosenInstance, setChosenInstance] = useState(Option.none<string>());
  const allChosen = hasData(query) && !isOpen;
  const finish = useEffectEvent(() => {
    onDone();
  });
  useEffect(() => {
    if (allChosen) finish();
  }, [allChosen]);
  const step = Option.getOrElse(maybeWorking, () =>
    Option.match(maybeOpen, {
      onNone: (): Step => ({ status: "loading" }),
      onSome: (resource): Step => ({ status: "choosingConnector", resource }),
    }),
  );
  const maybeShownProblem = Option.orElse(maybeProblem, () =>
    query._tag === "Failed"
      ? Option.some(formatFailure(query.error, "Couldn’t load required resources."))
      : groups._tag === "Failed"
        ? Option.some(formatFailure(groups.error, "Couldn’t load organization connectors."))
        : Option.none(),
  );

  const connected = async (resource: RequiredResource, mount: string, connectionId: string) => {
    setWorking(Option.some({ status: "listing", resource, mount, connection: connectionId }));
    setProblem(Option.none());
    if (Option.isNone(getConnectionOf({ mount, connectionId }))) {
      return setProblem(
        Option.some(userError("Couldn’t use that connection.", "The connection doesn’t match this connector.", "Go back and reconnect the account.")),
      );
    }
    const listed = await listRequiredResourceChoices({ organization, resource: resource.name, connection: connectionId }).catch(
      refusedBy("Couldn’t load available repositories."),
    );
    if (listed.status === "refused") {
      return setProblem(
        Option.some(
          listed.reason.startsWith("Couldn’t load available repositories.")
            ? listed.reason
            : userError(
                "Couldn’t load available repositories.",
                listed.reason.trim() === "" ? "This organization’s server couldn’t list repositories for that account." : listed.reason,
                "Check the account’s permissions or reconnect and try again.",
              ),
        ),
      );
    }
    setChosenInstance(Option.none());
    setWorking(Option.some({ status: "choosingInstance", resource, connection: connectionId, choices: listed.repositories }));
  };

  const recording = useRef(false);
  const record = async (input: { readonly resource: RequiredResource; readonly connection: string; readonly instance: string }) => {
    if (recording.current) return;
    recording.current = true;
    const maybePrevious = maybeWorking;
    setProblem(Option.none());
    setWorking(Option.some({ status: "recording" }));
    const answer = await chooseRequiredResource({
      organization: organization.name,
      resource: input.resource.name,
      connection: input.connection,
      instance: input.instance,
    }).catch(refusedBy("Couldn’t save your resource choice."));
    recording.current = false;
    setProblem(
      answer.status === "refused"
        ? Option.some(
            answer.reason.startsWith("Couldn’t save your resource choice.")
              ? answer.reason
              : userError(
                  "Couldn’t save your resource choice.",
                  answer.reason.trim() === "" ? "Jive’s server couldn’t record that selection." : answer.reason,
                  "Choose another repository or retry in a moment.",
                ),
          )
        : Option.none(),
    );
    setWorking(answer.status === "refused" ? maybePrevious : Option.none());
  };

  const error = <RowProblem maybeProblem={maybeShownProblem} />;

  if (step.status === "listing")
    return (
      <YStack gap="3">
        {Option.isNone(maybeProblem) ? (
          <Spinner color="color" />
        ) : (
          <>
            {error}
            <Actions>
              <SmallButton
                emphasis="primary"
                onPress={() => {
                  connected(step.resource, step.mount, step.connection);
                }}
              >
                Retry
              </SmallButton>
              <SmallButton emphasis="secondary" onPress={retry}>
                Back
              </SmallButton>
            </Actions>
          </>
        )}
      </YStack>
    );
  if (step.status === "loading" && query._tag === "Failed")
    return (
      <YStack>
        {error}
        <SmallButton emphasis="secondary" onPress={retry}>
          Retry
        </SmallButton>
      </YStack>
    );
  if (step.status === "loading" || step.status === "recording")
    return (
      <YStack gap="3">
        <Spinner color="color" self="flex-start" />
        {error}
      </YStack>
    );
  if (step.status === "choosingConnector") {
    const { resource } = step;
    const isResource = ({ provider, resourceType }: RequestedResource) => provider === resource.provider && resourceType === resource.type;
    const connectors = pipe(
      dataOf(groups),
      Option.flatMap(({ categories }) => Arr.findFirst(categories, ({ kind }) => kind === resource.provider)),
      Option.match({
        onNone: () => [],
        onSome: (category) => category.connectors.flatMap(deviceConnectorOf).filter(({ resourcePermissions }) => resourcePermissions.some(isResource)),
      }),
    );
    if (!hasData(groups) || !groups.data.canConnect || connectors.length === 0)
      return (
        <YStack gap="3">
          <RowName>{resource.label}</RowName>
          {groups._tag === "Loading" && !timedOut ? (
            <Dim>Checking organization connectors…</Dim>
          ) : (
            <Dim>
              {hasData(groups) && !groups.data.canConnect
                ? "Only organization owners can set up required resources. Ask an owner to finish this step."
                : "No connector is available for this resource yet. Wait for the organization server to finish starting, then select Retry."}
            </Dim>
          )}
          {error}
          <SmallButton
            emphasis="secondary"
            onPress={() => {
              reconnectToOrganization(organization);
              retry();
            }}
          >
            Retry
          </SmallButton>
        </YStack>
      );
    const maybeOnly = connectors.length === 1 ? Option.map(Arr.head(connectors), ({ mount }) => mount) : Option.none();
    const maybeMount = Option.orElse(maybeChosenConnector, () => maybeOnly);
    const maybeConnector = Arr.findFirst(connectors, ({ mount }) => Option.contains(maybeMount, mount));
    const accounts = Option.match(maybeConnector, {
      onNone: () => [],
      onSome: ({ connections }) => connections.filter(({ enabled }) => enabled.some(isResource)),
    });
    const maybeAccount = Option.orElse(
      Arr.findFirst(accounts, ({ connectionId }) => Option.contains(maybeChosenAccount, connectionId)),
      () => (accounts.length === 1 ? Arr.head(accounts) : Option.none()),
    );
    const nameOf = ({ maybeAccountName }: ConnectorAccount) => maybeAccountName;
    const proceed = (connector: DeviceConnector) => {
      setProblem(Option.none());
      if (Option.isNone(maybeAccount)) setWorking(Option.some({ status: "connecting", resource, connector }));
      else connected(resource, connector.mount, maybeAccount.value.connectionId);
    };
    return (
      <YStack gap="3">
        <RowName>{resource.label}</RowName>
        <ChoiceField
          name="Connector"
          value={Option.match(maybeConnector, { onNone: () => "Choose a connector", onSome: ({ name }) => name })}
          maybeSelected={Option.map(maybeConnector, ({ mount }) => mount)}
          options={connectors.map(({ mount, name }) => ({ key: mount, label: name }))}
          onChoose={(mount) => {
            setChosenConnector(Option.some(mount));
            setChosenAccount(Option.none());
          }}
        />
        {accounts.length > 1 && (
          <ChoiceField
            name="Connected account"
            value={Option.getOrElse(Option.flatMap(maybeAccount, nameOf), () => "Choose an account")}
            maybeSelected={Option.map(maybeAccount, ({ connectionId }) => connectionId)}
            options={accounts.map((account) => ({ key: account.connectionId, label: Option.getOrElse(nameOf(account), () => account.connectionId) }))}
            onChoose={(connectionId) => setChosenAccount(Option.some(connectionId))}
          />
        )}
        <Actions>
          <SmallButton
            emphasis="primary"
            disabled={Option.isNone(maybeConnector) || (accounts.length > 1 && Option.isNone(maybeAccount))}
            onPress={() => {
              if (Option.isSome(maybeConnector)) proceed(maybeConnector.value);
            }}
          >
            {Option.match(
              Option.filter(maybeConnector, () => accounts.length === 0),
              { onNone: () => "Continue", onSome: ({ name }) => `Connect ${name}` },
            )}
          </SmallButton>
        </Actions>
        {error}
      </YStack>
    );
  }
  if (step.status === "connecting") {
    const { resource, connector } = step;
    return (
      <YStack gap="3">
        <ConnectorSignIn
          organization={organization}
          mount={connector.mount}
          name={connector.name}
          declaration={connector.declaration}
          requested={[{ provider: resource.provider, resourceType: resource.type }]}
          maybeInitialInputs={Option.none()}
          fields={<></>}
          cancelLabel="Back"
          startAtOnce={connector.declaration.inputs.length === 0}
          onProgress={() => {}}
          onConnected={(connectionId) => {
            connected(resource, connector.mount, connectionId);
          }}
          onCancel={() => setWorking(Option.some({ status: "choosingConnector", resource }))}
        />
        {error}
      </YStack>
    );
  }
  const { resource, connection, choices } = step;
  const maybeInstance = Arr.findFirst(choices, ({ id }) => Option.contains(maybeChosenInstance, id));
  return (
    <YStack gap="3">
      <RowName>{resource.label}</RowName>
      <ChoiceField
        name="Repository"
        value={Option.match(maybeInstance, { onNone: () => (choices.length === 0 ? "None" : "Choose a repository"), onSome: ({ name }) => name })}
        maybeSelected={maybeChosenInstance}
        options={choices.map(({ id, name }) => ({ key: id, label: name }))}
        onChoose={(id) => setChosenInstance(Option.some(id))}
      />
      <Actions>
        <SmallButton
          emphasis="primary"
          disabled={Option.isNone(maybeInstance)}
          onPress={() => {
            if (Option.isSome(maybeInstance)) record({ resource, connection, instance: maybeInstance.value.id });
          }}
        >
          Choose
        </SmallButton>
      </Actions>
      <Actions>
        <SmallButton emphasis="secondary" onPress={retry}>
          Back
        </SmallButton>
      </Actions>
      {error}
    </YStack>
  );
}

/**
 * On an organization's page, for an organization made before it had to choose them (or left mid-way): the same step,
 * shown to an owner while a required resource is unchosen (`asksForRequiredResource`), gone once all are chosen.
 */
export function RequiredResourcesAsk({ organization }: { readonly organization: OrganizationServer }) {
  const users = useOrganizationUsers(organization.name);
  const required = useLiveQuery(
    api.organizations.requiredResources,
    whenSignedIn(useSessionToken(), (sessionToken) => ({ sessionToken, name: organization.name })),
  );
  if (!hasData(users) || !hasData(required)) return <></>;
  if (!asksForRequiredResource({ role: users.data.role, resources: required.data })) return <></>;
  return (
    <YStack role="group" aria-label="Required resources" mb="4">
      <RequiredResourcesStep organization={organization} onDone={async () => {}} />
    </YStack>
  );
}
