import { useEffect, useRef, useState } from "react";
import { connectorKinds, disconnectConnection, reassignRepositoryAccount, signsInHere, useConnectorKinds, useConnectorPackages, useOrganizationConnectorGroups, type Connector, type ConnectorAccount, type ConnectorGroups } from "../organizationConnectorsData";
import { useHoldRestart, withoutRestart } from "../appUpdate";
import { addDependency, useDependencyAdditions, useInstallAvailability, type DependencyCommit } from "../organizationDependenciesData";
import { failureOf } from "../problem";
import type { Organization } from "../session";
import { Dropdown, type DropdownOption } from "../theme/Dropdown";
import { ActionButton, Actions, ErrorText, Text, TextField, Value } from "../theme/components";
import { DenseRow, Dim, Row } from "../theme/rows";
import { Spinner, XStack, YStack } from "../theme/tamagui";
import { CommitLink } from "./AddConnector";
import { ConnectorField } from "./ConnectorField";
import { ConnectorConnection } from "./ConnectorConnection";
import { NpmTrustedPublishing } from "./NpmTrustedPublishing";
import { connectorKindDetail, UNKNOWN } from "./organizationTexts";
import type { OrganizationPageProps } from "./organizationTabs";

export type ConnectorSelection = { readonly kind: string; readonly provider?: string; readonly account?: string };
const CREATE_NEW = "create new";

export function OrganizationConnectors({ organization, connectorSelection, onConnectorSelectionChange }: OrganizationPageProps) {
  const read = useOrganizationConnectorGroups({ organization });
  const index = useConnectorKinds();
  const error = read.status === "error" ? read.error : index.status === "error" ? index.error : undefined;
  if (error !== undefined) return <Row><ErrorText mt="0" text="left">{failureOf(error)}</ErrorText></Row>;
  if (read.status !== "success" || index.status !== "success") return <Row items="center" borderBottomWidth={0}><Spinner color="color" /></Row>;
  return <ConnectorCatalog organization={organization} catalog={read.data} kinds={connectorKinds(index.data)}
    selection={connectorSelection} setSelection={onConnectorSelectionChange} />;
}

function ConnectorCatalog({ organization, catalog, kinds: indexedKinds, selection, setSelection }: {
  readonly organization: Organization;
  readonly catalog: ConnectorGroups;
  readonly kinds: readonly string[];
  readonly selection?: ConnectorSelection;
  readonly setSelection: (selection: ConnectorSelection) => void;
}) {
  const [menu, setMenu] = useState<"kinds" | "connectors">();
  const [pendingConnection, setPendingConnection] = useState<string>();
  const [signingIn, setSigningIn] = useState<{ readonly kind: string; readonly connectors: ReadonlyArray<Connector> }>();
  useHoldRestart(signingIn !== undefined);
  const pages = catalog.categories.find(({ kind }) => kind === "static-site-host")?.connectors.find(({ system, connections }) =>
    system === "github-pages" && connections.length === 0);
  const groups = indexedKinds.map((kind) => ({
    kind, connectors: catalog.categories.find((category) => category.kind === kind)?.connectors ?? [],
  }));
  const firstInstalledKind = catalog.categories.find(({ kind, connectors }) => connectors.length > 0 && indexedKinds.includes(kind))?.kind;
  const group = groups.find(({ kind }) => kind === (selection?.kind ?? firstInstalledKind)) ?? groups[0];
  const creating = selection?.provider === CREATE_NEW && group?.kind === selection.kind;
  const index = useConnectorPackages(group?.kind);
  const prefix = group === undefined ? undefined : `jive-connector-${group.kind}-`;
  const providers = index.status !== "success" || prefix === undefined ? [] : index.data.flatMap(({ name }) => {
    if (!name.startsWith(prefix) || name.length === prefix.length) return [];
    const system = name.slice(prefix.length);
    const connector = group?.connectors.find((entry) => entry.system === system);
    return [{ name, system, connector }];
  }).sort((a, b) => a.system.localeCompare(b.system));
  const provider = providers.find(({ name }) => name === selection?.provider)
    ?? providers.find(({ connector }) => connector !== undefined) ?? providers[0];
  const chosen = provider?.connector;
  const account = chosen?.connections.find(({ connectionId }) => connectionId === selection?.account) ?? chosen?.connections[0];
  const npmTrust = catalog.canConnect && organization.name === "jive-sh" && chosen?.system === "npm";
  const AccountSection = npmTrust ? NpmTrustedPublishing : PlainAccountSection;
  const waiting = pendingConnection !== undefined && !catalog.categories.some(({ connectors }) =>
    connectors.some(({ connections }) => connections.some(({ connectionId }) => connectionId === pendingConnection)));
  useEffect(() => { if (!waiting) setPendingConnection(undefined); }, [waiting]);
  const choose = (next: ConnectorSelection) => {
    setMenu(undefined);
    setPendingConnection(undefined);
    setSelection(next);
    setSigningIn(undefined);
  };
  const connected = (kind: string, connectionId: string) => {
    const mount = connectionId.split(":")[0];
    const connector = catalog.categories.find((category) => category.kind === kind)?.connectors.find((entry) => entry.mount === mount);
    choose({ kind, provider: connector === undefined ? undefined : `jive-connector-${kind}-${connector.system}`, account: connectionId });
    setPendingConnection(connectionId);
  };
  const kinds: DropdownOption[] = groups.map(({ kind, connectors }) => ({
    key: kind, label: kind, detail: connectorKindDetail(connectors), selected: group?.kind === kind,
    onPress: () => choose({ kind }),
  }));
  const options: DropdownOption[] = providers.map((entry) => ({
    key: entry.name, label: entry.system, detail: entry.connector === undefined ? "(not installed)" : `(${entry.connector.connections.length} connected)`,
    selected: !creating && provider === entry,
    onPress: () => { if (group !== undefined) choose({ kind: group.kind, provider: entry.name }); },
  }));
  if (group !== undefined && index.status === "success") {
    options.push({
      key: CREATE_NEW, label: CREATE_NEW, accent: true, selected: creating,
      onPress: () => choose({ kind: group.kind, provider: CREATE_NEW }),
    });
  }

  return <>
    {kinds.length > 0 ? <Dropdown label="Connector category" listLabel="Connector categories" shown={group?.kind ?? "Connectors"}
      shownDetail={group === undefined ? undefined : connectorKindDetail(group.connectors)} open={menu === "kinds"}
      onToggle={() => setMenu(menu === "kinds" ? undefined : "kinds")} options={kinds} /> : null}
    {!waiting && menu !== "kinds" && options.length > 0 ? <Dropdown label="Connector" listLabel="Connectors"
      shown={creating ? CREATE_NEW : provider?.system ?? "Connectors"}
      shownDetail={creating || provider === undefined ? undefined : chosen === undefined ? "(not installed)" : `(${chosen.connections.length} connected)`}
      open={menu === "connectors"}
      onToggle={() => setMenu(menu === "connectors" ? undefined : "connectors")} options={options} /> : null}
    {menu === undefined && signingIn !== undefined ? <YStack px="4" py="3" gap="3">
      <SignInChain organization={organization} connectors={signingIn.connectors} onCancel={() => setSigningIn(undefined)}
        onDone={(connectionId) => { connected(signingIn.kind, connectionId); setSigningIn(undefined); }} />
    </YStack>
      : menu === undefined ? waiting ? <Row items="center" borderBottomWidth={0}><Spinner color="color" /></Row>
      : index.status === "error" ? <Row><ErrorText mt="0" text="left">{failureOf(index.error)}</ErrorText></Row>
      : index.status !== "success" && group !== undefined ? <Row items="center" borderBottomWidth={0}><Spinner color="color" /></Row>
      : creating && group !== undefined ? <YStack px="4" py="3" gap="2">
        <Value>Describe the connector you want</Value>
        <TextField aria-label="Describe the connector you want" render="textarea" multiline minH={90}
          disabled opacity={0.55}
          placeholder={`e.g. a ${group.kind} connector for …`} />
        <XStack items="center" gap="2">
          <ActionButton emphasis="primary" size="small" disabled onPress={() => {}}>Build with agent</ActionButton>
          <Text color="muted-color" fontSize={12} fontStyle="italic">Coming soon</Text>
        </XStack>
      </YStack>
      : provider === undefined || group === undefined ? <Row><Dim>None</Dim></Row>
      : chosen === undefined ? <InstallConnector key={provider.name} organization={organization} label={provider.system} name={provider.name}
        catalog={catalog} />
        : account === undefined
          ? <UnconnectedConnector key={chosen.mount} connector={chosen} canConnect={catalog.canConnect} onConnect={() => {
            const others = catalog.categories.flatMap(({ connectors }) => connectors.filter((connector) =>
              connector.mount !== chosen.mount && connector.connections.length === 0 && signsInHere(connector)));
            setSigningIn({ kind: group.kind, connectors: [chosen, ...others] });
          }} />
          : <AccountSection key={account.connectionId} organization={organization} connectionId={account.connectionId}>
            <YStack px="4" pt="3" gap="2">
              <Dim>Accounts</Dim>
              {chosen.connections.map((connection) => {
                const usedBy = chosen.repositories?.filter((repo) => repo.connectionId === connection.connectionId).map(({ name }) => name);
                return <YStack key={connection.connectionId} gap="1">
                  <ActionButton emphasis="secondary" size="small" onPress={() => choose({ kind: group.kind, provider: provider.name, account: connection.connectionId })}>
                    {(connection === account ? "✓ " : "") + (connection.accountName ?? "Connected account")}
                  </ActionButton>
                  {usedBy === undefined ? null : <Dim>Used by: {usedBy.length === 0 ? "None" : usedBy.join(", ")}</Dim>}
                </YStack>;
              })}
              {catalog.canConnect && chosen.system === "github" && pages !== undefined && signsInHere(pages) ?
                <ActionButton emphasis="primary" size="small"
                  onPress={() => setSigningIn({ kind: "static-site-host", connectors: [pages] })}>Connect github-pages</ActionButton> : null}
              {catalog.canConnect && signsInHere(chosen) ? <ActionButton emphasis="secondary" size="small"
                onPress={() => setSigningIn({ kind: group.kind, connectors: [chosen] })}>+ Connect another account</ActionButton> : null}
            </YStack>
            <ConnectedConnector key={account.connectionId} connector={chosen} connection={account}
              disconnect={catalog.canConnect ? () => disconnectConnection({ organization, connectionId: account.connectionId }) : undefined}
              reassign={catalog.canConnect ? (repositoryId) => reassignRepositoryAccount({ organization, mount: chosen.mount, connectionId: account.connectionId, repositoryId }) : undefined} />
          </AccountSection> : null}
  </>;
}

function PlainAccountSection({ children }: Parameters<typeof NpmTrustedPublishing>[0]) { return <>{children}</>; }

function InstallConnector({ organization, label, name, catalog }: {
  readonly organization: Organization;
  readonly label: string;
  readonly name: string;
  readonly catalog: ConnectorGroups;
}) {
  const inFlight = useRef(false);
  const [busy, setBusy] = useState(false);
  const [receipt, setReceipt] = useState<DependencyCommit>();
  const [problem, setProblem] = useState<string>();
  const owner = catalog.canConnect;
  const availability = useInstallAvailability(organization, catalog, owner);
  const disabled = availability.available ? undefined : availability.reason;
  const additions = useDependencyAdditions({ organization, enabled: owner && disabled === undefined });
  const addition = additions.status === "success" ? additions.data.get(name) : undefined;
  const commit = addition ?? receipt;
  const install = async () => {
    if (inFlight.current || disabled !== undefined) return;
    inFlight.current = true;
    setBusy(true);
    setProblem(undefined);
    try {
      setReceipt(await withoutRestart(() => addDependency({ organization, name })));
    } catch (error) {
      setProblem(failureOf(error));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };

  return <YStack px="4" py="3" gap="2">
    {commit === undefined ? <>
      <Value>{label} isn’t installed in {organization.name}.</Value>
      {owner ? <Actions>
        <ActionButton emphasis="primary" size="small" disabled={disabled !== undefined || busy} onPress={() => void install()}>
          {busy ? "Installing…" : "+ Install connector"}
        </ActionButton>
      </Actions> : null}
      {owner && disabled !== undefined ? <Dim>{disabled}</Dim> : null}
    </> : <>
      <Value>{addition?.deployed ? "Installed" : "Deploying"}</Value>
      <CommitLink commit={commit} />
    </>}
    {problem === undefined ? null : <ErrorText mt="0" text="left">{problem}</ErrorText>}
  </YStack>;
}

const resourceLabel = (type: string) => {
  const plural = type.endsWith("y") ? type.slice(0, -1) + "ies" : type.endsWith("s") ? type : type + "s";
  return plural.charAt(0).toUpperCase() + plural.slice(1).replaceAll("-", " ");
};

/**
 * A connector the organization installed and hasn't connected, with its Connect button for an owner when the app can
 * run its sign-in. Connect starts this connector's sign-in, then every other installed connector's that has no
 * connection and signs in by device code, one after another on one screen (`SignInChain`).
 */
function UnconnectedConnector({ connector, canConnect, onConnect }: {
  readonly connector: Connector;
  readonly canConnect: boolean;
  readonly onConnect: () => void;
}) {
  const available = signsInHere(connector);
  return <YStack px="4" py="3" gap="2">
    <Dim>Account</Dim>
    <Value>{available || !canConnect ? "⚠ Not connected" : "⚠ Not connected · Sign-in unavailable"}</Value>
    {canConnect && available ? <Actions>
      <ActionButton emphasis="primary" size="small" onPress={onConnect}>{`Connect ${connector.system}`}</ActionButton>
    </Actions> : null}
  </YStack>;
}

/** Device-code sign-ins of several connectors, one after another on one screen; `onDone` gets the first one's connection. */
function SignInChain({ organization, connectors, onCancel, onDone }: {
  readonly organization: Organization;
  readonly connectors: ReadonlyArray<Connector>;
  readonly onCancel: () => void;
  readonly onDone: (connectionId: string) => void;
}) {
  const [connected, setConnected] = useState<ReadonlyArray<string>>([]);
  const current = connectors[connected.length];
  if (current === undefined || current.connect === null) return null;
  const chain = connectors.map((connector, index) => ({
    name: connector.system,
    state: index < connected.length ? "connected" as const : index === connected.length ? "waiting" as const : "next" as const,
  }));
  return <ConnectorConnection key={current.mount} organization={organization} mount={current.mount} name={current.system} declaration={current.connect}
    fields={null} cancelLabel="Cancel" chain={chain} startAtOnce onCancel={onCancel} onConnected={(connectionId) => {
      const now = [...connected, connectionId];
      if (now.length === connectors.length) onDone(now[0]!);
      else setConnected(now);
    }} />;
}

function ConnectedConnector({ connector, connection, disconnect, reassign }: {
  readonly connector: Connector;
  readonly connection: ConnectorAccount;
  readonly disconnect?: () => Promise<void>;
  readonly reassign?: (repositoryId: string) => Promise<void>;
}) {
  const [working, setWorking] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [problem, setProblem] = useState<string>();
  return <YStack px="4" py="3" gap="2">
    <Dim>Account</Dim>
    <Value>{connection.accountName === null ? "✓ Connected" : `${connection.accountName} · ✓ Connected`}</Value>
    {connector.repositories === undefined ? null : <RepositoryUsage key={connection.connectionId} repositories={connector.repositories}
      connectionId={connection.connectionId} reassign={reassign} />}
    {connector.resourceTypes.map((type) => {
      const resources = connection.resources?.filter((resource) => resource.type === type);
      return <YStack key={type} gap="1">
        <Dim>{resourceLabel(type)}</Dim>
        {resources === undefined ? <Value>{UNKNOWN}</Value> : resources.length === 0 ? <Value>None</Value> : resources.map(({ id, name }) => <Value key={id}>{name}</Value>)}
      </YStack>;
    })}
    {disconnect === undefined ? null : <Actions>
      {working ? <Spinner color="color" /> : confirming ? <>
        <ActionButton emphasis="secondary" size="small" label={`Confirm disconnect ${connector.system}`} onPress={() => {
          setWorking(true);
          setProblem(undefined);
          void disconnect().catch((error) => setProblem(failureOf(error))).finally(() => { setWorking(false); setConfirming(false); });
        }}>Disconnect</ActionButton>
        <ActionButton emphasis="secondary" size="small" onPress={() => setConfirming(false)}>Cancel</ActionButton>
      </> : <ActionButton emphasis="secondary" size="small" label={`Disconnect ${connector.system}`} onPress={() => setConfirming(true)}>Disconnect</ActionButton>}
    </Actions>}
    {problem === undefined ? null : <DenseRow><ErrorText mt="0" text="left">{problem}</ErrorText></DenseRow>}
  </YStack>;
}

function RepositoryUsage({ repositories, connectionId, reassign }: {
  readonly repositories: NonNullable<Connector["repositories"]>;
  readonly connectionId: string;
  readonly reassign?: (repositoryId: string) => Promise<void>;
}) {
  const [selected, select] = useState<string>();
  const [working, setWorking] = useState(false);
  const [problem, setProblem] = useState<string>();
  const alternatives = repositories.filter((repo) => repo.connectionId !== connectionId);
  const chosen = alternatives.find(({ id }) => id === selected);
  return <YStack gap="2">
    {reassign === undefined || alternatives.length === 0 ? null : <>
      <ConnectorField name="Use this account for" value={chosen?.name ?? "Choose a repository"} selected={chosen?.id}
        options={working ? [] : alternatives.map(({ id, name }) => ({ key: id, label: name }))}
        onChoose={(id) => { select(id); setProblem(undefined); }} />
      {chosen === undefined ? null : <Actions>
        <ActionButton emphasis="primary" size="small" disabled={working} onPress={() => {
          setWorking(true);
          setProblem(undefined);
          void reassign(chosen.id).then(() => select(undefined), (error) => setProblem(failureOf(error))).finally(() => setWorking(false));
        }}>{working ? "Saving…" : "Use this account"}</ActionButton>
      </Actions>}
    </>}
    {problem === undefined ? null : <ErrorText mt="0" text="left">{problem}</ErrorText>}
  </YStack>;
}
