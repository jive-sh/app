import { useEffect, useState } from "react";
import { disconnectConnection, signsInHere, useOrganizationConnectorGroups, type Connector, type ConnectorAccount, type ConnectorGroups } from "../organizationConnectorsData";
import { ORGANIZATION_DEPENDENCY_ADD_ENABLED } from "../organizationDependencyAdd";
import { failureOf } from "../problem";
import type { Organization } from "../session";
import { Dropdown, type DropdownOption } from "../theme/Dropdown";
import { ActionButton, Actions, ErrorText, Value } from "../theme/components";
import { DenseRow, Dim, Row } from "../theme/rows";
import { Spinner, YStack } from "../theme/tamagui";
import { AddConnector } from "./AddConnector";
import { ConnectorConnection } from "./ConnectorConnection";
import type { OrganizationPageProps } from "./organizationTabs";

type Selection = { readonly kind: string; readonly entry?: string };
type AddDraft = { readonly revision: number; readonly kind?: string };
/** One row of a category: a connection of a connector, or a connector the organization installed and hasn't connected. */
type Entry = { readonly key: string; readonly connector: Connector; readonly connection?: ConnectorAccount };

const addLabel = "+ Add connector";

export function OrganizationConnectors({ organization }: OrganizationPageProps) {
  const read = useOrganizationConnectorGroups({ organization });
  if (read.status === "error") return <Row><ErrorText mt="0" text="left">{failureOf(read.error)}</ErrorText></Row>;
  if (read.status !== "success") return <Row items="center" borderBottomWidth={0}><Spinner color="color" /></Row>;
  return <ConnectorCatalog organization={organization} catalog={read.data} />;
}

const entriesOf = (connectors: ReadonlyArray<Connector>): ReadonlyArray<Entry> => connectors.flatMap((connector) => connector.connections.length === 0
  ? [{ key: connector.mount, connector }]
  : connector.connections.map((connection) => ({ key: connection.connectionId, connector, connection })));


function ConnectorCatalog({ organization, catalog }: { readonly organization: Organization; readonly catalog: ConnectorGroups }) {
  const [menu, setMenu] = useState<"kinds" | "connectors">();
  const [selection, setSelection] = useState<Selection>();
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState<AddDraft>();
  const [inProgress, setInProgress] = useState(false);
  const [pendingConnection, setPendingConnection] = useState<string>();
  /** The connectors being signed in on this screen, kept as they were when it began, so a connection that lands mid-chain doesn't end it. */
  const [signingIn, setSigningIn] = useState<{ readonly kind: string; readonly connectors: ReadonlyArray<Connector> }>();
  const groups = catalog.categories.filter(({ connectors }) => connectors.length > 0);
  const group = groups.find(({ kind }) => kind === selection?.kind) ?? groups[0];
  const entries = group === undefined ? [] : entriesOf(group.connectors);
  const chosen = entries.find(({ key }) => key === selection?.entry) ?? entries[0];
  const waiting = pendingConnection !== undefined && !catalog.categories.some(({ connectors }) =>
    connectors.some(({ connections }) => connections.some(({ connectionId }) => connectionId === pendingConnection)));
  useEffect(() => { if (!waiting) setPendingConnection(undefined); }, [waiting]);
  const canAdd = ORGANIZATION_DEPENDENCY_ADD_ENABLED && catalog.canConnect;
  const showAdd = canAdd && adding;
  const labelOf = ({ connector, connection }: Entry) => connection !== undefined && connector.connections.length > 1 && connection.accountName !== null
    ? `${connector.name} · ${connection.accountName}` : connector.name;
  const begin = (kind?: string) => {
    if (draft === undefined || (!inProgress && kind !== undefined)) setDraft({ revision: (draft?.revision ?? 0) + 1, kind });
    setAdding(true);
    setMenu(undefined);
  };
  const finish = () => {
    setAdding(false);
    setDraft(undefined);
    setInProgress(false);
  };
  const choose = (next: Selection) => {
    setMenu(undefined);
    setPendingConnection(undefined);
    setSelection(next);
    setAdding(false);
  };
  const connected = (kind: string, connectionId: string) => {
    choose({ kind, entry: connectionId });
    setPendingConnection(connectionId);
  };
  const kinds: DropdownOption[] = groups.map(({ kind, name: label }) => ({
    key: kind, label, selected: !showAdd && group?.kind === kind, onPress: () => choose({ kind }),
  }));
  if (canAdd) kinds.push({ key: "add", label: addLabel, selected: showAdd, onPress: () => begin() });
  const options: DropdownOption[] = entries.map((entry) => ({
    key: entry.key, label: labelOf(entry), selected: chosen === entry,
    onPress: () => { if (group !== undefined) choose({ kind: group.kind, entry: entry.key }); },
  }));
  if (canAdd && group !== undefined) options.push({
    key: "add", label: `+ Add ${group.name.toLowerCase()} connector`, onPress: () => begin(group.kind),
  });

  return <>
    {kinds.length > 0 ? <Dropdown label="Connector category" listLabel="Connector categories" shown={showAdd || (canAdd && (waiting || group === undefined)) ? addLabel : group?.name ?? "Connectors"} open={menu === "kinds"}
      onToggle={() => setMenu(menu === "kinds" ? undefined : "kinds")} options={kinds} /> : null}
    {!showAdd && !waiting && chosen !== undefined && menu !== "kinds" ? <Dropdown label="Connector" listLabel="Connectors" shown={labelOf(chosen)} open={menu === "connectors"}
      onToggle={() => setMenu(menu === "connectors" ? undefined : "connectors")} options={options} /> : null}
    {!showAdd && menu === undefined && signingIn !== undefined ? <YStack px="4" py="3" gap="3">
      <SignInChain organization={organization} connectors={signingIn.connectors} onCancel={() => setSigningIn(undefined)}
        onDone={(connectionId) => { connected(signingIn.kind, connectionId); setSigningIn(undefined); }} />
    </YStack>
      : !showAdd && menu === undefined ? waiting ? <Row items="center" borderBottomWidth={0}><Spinner color="color" /></Row>
      : chosen === undefined || group === undefined ? <Row><Dim>None</Dim></Row>
        : chosen.connection === undefined
          ? <UnconnectedConnector key={chosen.key} connector={chosen.connector} canConnect={catalog.canConnect} onConnect={() => {
            const others = catalog.categories.flatMap(({ connectors }) => connectors.filter((connector) =>
              connector.mount !== chosen.connector.mount && connector.connections.length === 0 && signsInHere(connector)));
            setSigningIn({ kind: group.kind, connectors: [chosen.connector, ...others] });
          }} />
          : <ConnectedConnector key={chosen.key} connector={chosen.connector} connection={chosen.connection}
            disconnect={catalog.canConnect ? () => disconnectConnection({ organization, connectionId: chosen.connection!.connectionId }) : undefined} /> : null}
    {canAdd && draft !== undefined ? <YStack style={{ display: showAdd && menu === undefined ? "flex" : "none" }}>
      <AddConnector key={draft.revision} organization={organization} groups={catalog.categories} initialKind={draft.kind}
        onProgress={setInProgress} onCancel={finish} onConnected={(kind, connectionId) => {
          connected(kind, connectionId);
          finish();
        }} />
    </YStack> : null}
  </>;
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
      <ActionButton emphasis="primary" size="small" onPress={onConnect}>{`Connect ${connector.name}`}</ActionButton>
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
    name: connector.name,
    state: index < connected.length ? "connected" as const : index === connected.length ? "waiting" as const : "next" as const,
  }));
  return <ConnectorConnection key={current.mount} organization={organization} mount={current.mount} name={current.name} declaration={current.connect}
    fields={null} cancelLabel="Cancel" chain={chain} startAtOnce onCancel={onCancel} onConnected={(connectionId) => {
      const now = [...connected, connectionId];
      if (now.length === connectors.length) onDone(now[0]!);
      else setConnected(now);
    }} />;
}

function ConnectedConnector({ connector, connection, disconnect }: { readonly connector: Connector; readonly connection: ConnectorAccount; readonly disconnect?: () => Promise<void> }) {
  const [working, setWorking] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [problem, setProblem] = useState<string>();
  return <YStack px="4" py="3" gap="2">
    <Dim>Account</Dim>
    <Value>{connection.accountName === null ? "✓ Connected" : `${connection.accountName} · ✓ Connected`}</Value>
    {connector.resourceTypes.map((type) => {
      const resources = connection.resources.filter((resource) => resource.type === type);
      return <YStack key={type} gap="1">
        <Dim>{resourceLabel(type)}</Dim>
        {resources.length === 0 ? <Value>None</Value> : resources.map(({ id, name }) => <Value key={id}>{name}</Value>)}
      </YStack>;
    })}
    {disconnect === undefined ? null : <Actions>
      {working ? <Spinner color="color" /> : confirming ? <>
        <ActionButton emphasis="secondary" size="small" label={`Confirm disconnect ${connector.name}`} onPress={() => {
          setWorking(true);
          setProblem(undefined);
          void disconnect().catch((error) => setProblem(failureOf(error))).finally(() => { setWorking(false); setConfirming(false); });
        }}>Disconnect</ActionButton>
        <ActionButton emphasis="secondary" size="small" onPress={() => setConfirming(false)}>Cancel</ActionButton>
      </> : <ActionButton emphasis="secondary" size="small" label={`Disconnect ${connector.name}`} onPress={() => setConfirming(true)}>Disconnect</ActionButton>}
    </Actions>}
    {problem === undefined ? null : <DenseRow><ErrorText mt="0" text="left">{problem}</ErrorText></DenseRow>}
  </YStack>;
}
