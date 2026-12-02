import { api } from "@jive-sh/server-client";
import { useState } from "react";
import { useLiveQuery } from "../liveQueries";
import { ActionButton, ErrorText } from "../theme/components";
import { Dim, RowName } from "../theme/rows";
import { XStack, YStack } from "../theme/tamagui";
import { ConnectorConnection } from "./ConnectorConnection";
import { ConnectorField } from "./ConnectorField";
import { connectorLabel } from "../connectorSignIn";
import type { Connector } from "./OrganizationConnectors";

const abstractPrefix = "jive-abstract-connector-";
const connectorPackage = (kind: string, system: string) => `jive-connector-${kind}-${system}`;

export function AddConnector({ organization, groups, initialKind, onConnected, onProgress, onCancel }: {
  readonly organization: string;
  readonly groups: ReadonlyArray<{ readonly kind: string; readonly connectors: ReadonlyArray<Connector> }>;
  readonly initialKind?: string;
  readonly onConnected: (kind: string, connectionId: string) => void;
  readonly onProgress: (inProgress: boolean) => void;
  readonly onCancel: () => void;
}) {
  const [kind, setKind] = useState(initialKind);
  const [system, setSystem] = useState<string>();
  const abstracts = useLiveQuery(api.packageIndex.list, { kind: "abstraction" });
  const packages = useLiveQuery(api.packageIndex.list, kind === undefined ? "skip" : { kind: "connector" });
  const kinds = abstracts.status === "success" ? abstracts.data.flatMap(({ name }) => name.startsWith(abstractPrefix)
    ? [{ key: name.slice(abstractPrefix.length), label: connectorLabel(name.slice(abstractPrefix.length)) }] : []) : [];
  const installed = groups.find((group) => group.kind === kind)?.connectors ?? [];
  const published = new Set(packages.status === "success" ? packages.data.map(({ name }) => name) : []);
  const connectors = kind === undefined ? [] : installed.filter((connector) => published.has(connectorPackage(kind, connector.system)));
  const chosen = connectors.find((connector) => connector.system === system) ?? (connectors.length === 1 ? connectors[0] : undefined);
  const label = kind === undefined ? undefined : connectorLabel(kind);
  const fields = <>
    <RowName>Add connector</RowName>
    {abstracts.status === "error" ? <ErrorText mt="0" text="left">Unavailable</ErrorText> : null}
    <ConnectorField name="Kind" value={label ?? (abstracts.status === "pending" ? "Loading…" : "Choose a kind")}
      options={kinds} selected={kind} onChoose={(next) => { setKind(next); setSystem(undefined); }} />
    {kind === undefined ? null : <>
      <ConnectorField name="Connector" value={chosen?.name ?? (packages.status === "pending" ? "Loading…" : connectors.length === 0 ? "None yet" : "Choose a connector")}
        options={connectors.map(({ system, name }) => ({ key: system, label: name }))} selected={chosen?.system} onChoose={setSystem} />
      {packages.status === "error" ? <ErrorText mt="0" text="left">Unavailable</ErrorText> : null}
    </>}
  </>;

  return <YStack px="4" py="3" gap="3">
    {kind !== undefined && chosen?.connect != null ? <ConnectorConnection key={kind + "/" + chosen.system}
      organization={organization} system={chosen.system} name={chosen.name} declaration={chosen.connect}
      fields={fields} onProgress={onProgress} onCancel={onCancel} onConnected={(connectionId) => onConnected(kind, connectionId)} /> : <>
      {fields}
      {chosen === undefined ? null : <Dim>{chosen.connectHosts.includes("extension") ? "Extension only" : "Unavailable"}</Dim>}
      <XStack><ActionButton emphasis="secondary" size="small" onPress={onCancel}>Cancel</ActionButton></XStack>
    </>}
  </YStack>;
}
