import { api } from "@jive-sh/server-client";
import type { FunctionReturnType } from "convex/server";
import { useEffect, useState } from "react";
import type { ConnectorConnectDeclaration } from "../connectorSignIn";
import { useLiveQuery, useLiveSession } from "../liveQueries";
import { disconnectGitHub } from "../connectorSignInClient";
import { failureOf } from "../problem";
import { Dropdown, type DropdownOption } from "../theme/Dropdown";
import { ActionButton, Actions, ErrorText, Value } from "../theme/components";
import { DenseRow, Dim, Row } from "../theme/rows";
import { Spinner, YStack } from "../theme/tamagui";
import { AddConnector } from "./AddConnector";
import type { OrganizationPageProps } from "./organizationTabs";

type Catalog = FunctionReturnType<typeof api.organizations.connectorGroups>;
type Group = Catalog["categories"][number];
export type Connector = Group["connectors"][number] & { readonly connect?: ConnectorConnectDeclaration | null };
type Connection = Connector["connections"][number];
type Selection = { readonly kind: string; readonly connectionId?: string };
type AddDraft = { readonly revision: number; readonly kind?: string };

const addLabel = "+ Add connector";

export function OrganizationConnectors({ organization: { name } }: OrganizationPageProps) {
  const token = useLiveSession();
  const read = useLiveQuery(api.organizations.connectorGroups, token === undefined ? "skip" : { sessionToken: token, name });
  if (read.status === "error") return <Row><ErrorText mt="0" text="left">{failureOf(read.error)}</ErrorText></Row>;
  if (read.status !== "success") return <Row items="center" borderBottomWidth={0}><Spinner color="color" /></Row>;
  return <ConnectorCatalog name={name} catalog={read.data} />;
}

function ConnectorCatalog({ name, catalog }: { readonly name: string; readonly catalog: Catalog }) {
  const [menu, setMenu] = useState<"kinds" | "connectors">();
  const [selection, setSelection] = useState<Selection>();
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState<AddDraft>();
  const [inProgress, setInProgress] = useState(false);
  const [pendingConnection, setPendingConnection] = useState<Selection>();
  const groups = catalog.categories.filter(({ connectors }) => connectors.some(({ connections }) => connections.length > 0));
  const group = groups.find(({ kind }) => kind === selection?.kind) ?? groups[0];
  const connections = group?.connectors.flatMap((connector) => connector.connections.map((connection) => ({ connector, connection }))) ?? [];
  const chosen = connections.find(({ connection }) => connection.connectionId === selection?.connectionId) ?? connections[0];
  const waiting = pendingConnection !== undefined && !catalog.categories.some(({ kind, connectors }) => kind === pendingConnection.kind
    && connectors.some(({ connections }) => connections.some(({ connectionId }) => connectionId === pendingConnection.connectionId)));
  useEffect(() => { if (!waiting) setPendingConnection(undefined); }, [waiting]);
  const showAdd = catalog.canConnect && adding;
  const labelOf = ({ connector, connection }: { readonly connector: Connector; readonly connection: Connection }) => connector.connections.length > 1 && connection.accountName !== null
    ? `${connector.name} · ${connection.accountName}` : connector.name;
  const begin = (kind?: string) => {
    if (draft === undefined || (!inProgress && kind !== undefined)) {
      setDraft({ revision: (draft?.revision ?? 0) + 1, kind });
    }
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
  const kinds: DropdownOption[] = groups.map(({ kind, name: label }) => ({
    key: kind, label, selected: !showAdd && group?.kind === kind, onPress: () => choose({ kind }),
  }));
  if (catalog.canConnect) kinds.push({ key: "add", label: addLabel, selected: showAdd, onPress: () => begin() });
  const options: DropdownOption[] = connections.map((entry) => ({
    key: entry.connection.connectionId, label: labelOf(entry), selected: chosen === entry,
    onPress: () => { if (group !== undefined) choose({ kind: group.kind, connectionId: entry.connection.connectionId }); },
  }));
  if (catalog.canConnect && group !== undefined) options.push({
    key: "add", label: `+ Add ${group.name.toLowerCase()} connector`, onPress: () => begin(group.kind),
  });

  return <>
    {kinds.length > 0 ? <Dropdown label="Connector category" listLabel="Connector categories" shown={showAdd || waiting || group === undefined ? addLabel : group.name} open={menu === "kinds"}
      onToggle={() => setMenu(menu === "kinds" ? undefined : "kinds")} options={kinds} /> : null}
    {!showAdd && !waiting && chosen !== undefined && menu !== "kinds" ? <Dropdown label="Connector" listLabel="Connectors" shown={labelOf(chosen)} open={menu === "connectors"}
      onToggle={() => setMenu(menu === "connectors" ? undefined : "connectors")} options={options} /> : null}
    {!showAdd && menu === undefined ? waiting ? <Row items="center" borderBottomWidth={0}><Spinner color="color" /></Row>
      : chosen === undefined ? <Row><Dim>None</Dim></Row>
        : <ConnectedConnector key={chosen.connection.connectionId} connector={chosen.connector} connection={chosen.connection}
          disconnect={catalog.canConnect && chosen.connector.system === "github" && chosen.connector.connections.length === 1 ? () => disconnectGitHub(name) : undefined} /> : null}
    {catalog.canConnect && draft !== undefined ? <YStack style={{ display: showAdd && menu === undefined ? "flex" : "none" }}>
      <AddConnector key={draft.revision} organization={name} groups={catalog.categories} initialKind={draft.kind}
        onProgress={setInProgress} onCancel={finish} onConnected={(kind, connectionId) => {
          const next = { kind, connectionId };
          choose(next);
          setPendingConnection(next);
          finish();
        }} />
    </YStack> : null}
  </>;
}

const resourceLabel = (type: string) => {
  const plural = type.endsWith("y") ? type.slice(0, -1) + "ies" : type.endsWith("s") ? type : type + "s";
  return plural.charAt(0).toUpperCase() + plural.slice(1).replaceAll("-", " ");
};

function ConnectedConnector({ connector, connection, disconnect }: { readonly connector: Connector; readonly connection: Connection; readonly disconnect?: () => Promise<void> }) {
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
