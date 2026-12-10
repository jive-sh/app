import { useEffect, useRef, useState } from "react";
import { Linking } from "react-native";
import { withoutRestart } from "../appUpdate";
import { connectorKinds, signsInHere, useConnectorIndex, type Connector } from "../organizationConnectorsData";
import { addDependency, useDependencyAdditions, type DependencyCommit, type InstallAvailability } from "../organizationDependenciesData";
import { failureOf } from "../problem";
import type { Organization } from "../session";
import { ActionButton, Actions, ErrorText, Value } from "../theme/components";
import { Dim, RowName } from "../theme/rows";
import { Spinner, XStack, YStack } from "../theme/tamagui";
import { ConnectorConnection } from "./ConnectorConnection";
import { ConnectorField } from "./ConnectorField";

const connectorPrefix = (kind: string) => `jive-connector-${kind}-`;

/** An indexed connector goes straight to sign-in if installed, or through a commit and deployment first. */
export function AddConnector({ organization, groups, initialKind, cancelLabel = "Cancel", onConnected, onProgress, onCancel, availability }: {
  readonly organization: Pick<Organization, "name" | "convexServer">;
  readonly groups: ReadonlyArray<{ readonly kind: string; readonly connectors: ReadonlyArray<Connector> }>;
  readonly initialKind?: string;
  readonly onConnected: (kind: string, connectionId: string) => void;
  readonly cancelLabel?: string;
  readonly onProgress?: (inProgress: boolean) => void;
  readonly onCancel: () => void;
  readonly availability: InstallAvailability;
}) {
  const installBlocked = availability.available ? undefined : availability.reason;
  const [kind, setKind] = useState(initialKind);
  const [chosenPackage, setChosenPackage] = useState<string>();
  const [adding, setAdding] = useState(false);
  const submitting = useRef(false);
  const [receipt, setReceipt] = useState<{ readonly label: string; readonly commit: DependencyCommit }>();
  const committed = receipt?.commit;
  const [problem, setProblem] = useState<string>();
  const { abstracts, packages } = useConnectorIndex(kind);
  const kinds = abstracts.status === "success" ? connectorKinds(abstracts.data).map((key) => ({ key, label: key })) : [];
  const installed = groups.find((group) => group.kind === kind)?.connectors ?? [];
  const prefix = kind === undefined ? undefined : connectorPrefix(kind);
  const offered = prefix === undefined || packages.status !== "success" ? [] : packages.data.flatMap(({ name }) => {
    if (!name.startsWith(prefix) || name.length === prefix.length) return [];
    const system = name.slice(prefix.length);
    const connector = installed.find((one) => one.system === system);
    return [{ name, connector, label: system }];
  }).sort((a, b) => a.label.localeCompare(b.label));
  const chosen = offered.find(({ name }) => name === (committed?.package ?? chosenPackage)) ?? (offered.length === 1 ? offered[0] : undefined);
  const additions = useDependencyAdditions({
    organization, enabled: installBlocked === undefined && chosen !== undefined && chosen.connector === undefined,
  });
  const addition = chosen === undefined || additions.status !== "success" ? undefined : additions.data.get(chosen.name);
  // A commit can arrive before the subscription update. Keep its receipt until the corresponding row arrives.
  const commit = committed !== undefined && committed.commit !== addition?.commit ? committed : addition;

  const add = async ({ name, label }: { readonly name: string; readonly label: string }) => {
    if (submitting.current || installBlocked !== undefined) return;
    submitting.current = true;
    setAdding(true);
    setProblem(undefined);
    onProgress?.(true);
    try {
      const commit = await withoutRestart(() => addDependency({ organization, name }));
      setReceipt({ label, commit });
    } catch (cause) {
      setProblem(failureOf(cause));
    } finally {
      submitting.current = false;
      setAdding(false);
      onProgress?.(false);
    }
  };

  const fields = <>
    <RowName>Add connector</RowName>
    {abstracts.status === "error" ? <ErrorText mt="0" text="left">Unavailable</ErrorText> : null}
    <ConnectorField name="Kind" value={kind === undefined ? (abstracts.status === "pending" ? "Loading…" : "Choose a kind") : kind}
      options={adding ? [] : kinds} selected={kind} onChoose={(next) => { setKind(next); setChosenPackage(undefined); setProblem(undefined); }} />
    {kind === undefined ? null : <>
      <ConnectorField name="Connector" value={chosen?.label ?? (packages.status === "pending" ? "Loading…" : offered.length === 0 ? "None yet" : "Choose a connector")}
        options={adding ? [] : offered.map(({ name, label }) => ({ key: name, label }))} selected={chosen?.name}
        onChoose={(next) => { setChosenPackage(next); setProblem(undefined); }} />
      {packages.status === "error" ? <ErrorText mt="0" text="left">Unavailable</ErrorText> : null}
    </>}
  </>;
  const cancel = <ActionButton emphasis="secondary" size="small" disabled={adding} onPress={onCancel}>{cancelLabel}</ActionButton>;

  if (kind !== undefined && chosen?.connector !== undefined) {
    const connector = chosen.connector;
    // A connector mounted without resource selection lists no offers, and its sign-in asks for none.
    const selectsResources = connector.offers.length > 0;
    const requested = connector.offers.filter(({ provider }) => provider === kind);
    return <YStack px="4" py="3" gap="3">
      {(!selectsResources || requested.length > 0) && signsInHere(connector) ? <ConnectorConnection key={connector.mount}
        organization={organization} mount={connector.mount} name={connector.system} declaration={connector.connect}
        requested={requested}
        fields={fields} cancelLabel={cancelLabel} onProgress={onProgress} onCancel={onCancel} onConnected={(connectionId) => onConnected(kind, connectionId)} /> : <>
        {fields}
        <Dim>{connector.connectHosts.includes("extension") && !connector.connectHosts.includes("app") ? "Extension only" : "Sign-in unavailable"}</Dim>
        <Actions>{cancel}</Actions>
      </>}
    </YStack>;
  }

  if (commit !== undefined) return <YStack px="4" py="3" gap="3">
    <RowName>{receipt?.label ?? chosen?.label}</RowName>
    <YStack gap="1"><Dim>Status</Dim><Value>{commit === addition && addition.deployed ? "◌ Starting" : "◌ Deploying"}</Value></YStack>
    <YStack gap="1"><Dim>Version</Dim><Value>{commit.version}</Value></YStack>
    <CommitLink commit={commit} />
    <Actions>
      <ActionButton emphasis="secondary" size="small" disabled={adding} onPress={onCancel}>{cancelLabel === "Cancel" ? "Close" : cancelLabel}</ActionButton>
    </Actions>
  </YStack>;

  return <YStack px="4" py="3" gap="3">
    {fields}
    {chosen === undefined ? null : <ConnectorVersion key={chosen.name} name={chosen.name} />}
    <Actions>
      {chosen === undefined ? null : installBlocked !== undefined
        ? <ActionButton emphasis="primary" size="small" disabled onPress={() => void add(chosen)}>+ Install connector</ActionButton>
        : adding || additions.status === "pending" ? <Spinner color="color" />
        : additions.status === "success" ? <ActionButton emphasis="primary" size="small" onPress={() => void add(chosen)}>+ Install connector</ActionButton> : null}
      {cancel}
    </Actions>
    {chosen !== undefined && installBlocked !== undefined ? <Dim>{installBlocked}</Dim> : null}
    {chosen !== undefined && additions.status === "error" ? <ErrorText mt="0" text="left">Add unavailable</ErrorText> : null}
    {problem === undefined ? null : <ErrorText mt="0" text="left">{problem}</ErrorText>}
  </YStack>;
}

/** The registry preview is informational. The organization's server resolves and pins the version at commit time. */
function ConnectorVersion({ name }: { readonly name: string }) {
  const [version, setVersion] = useState("Loading…");
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15_000);
    let active = true;
    void (async () => {
      let latest = "Unavailable";
      try {
        const response = await fetch(`https://registry.npmjs.org/${encodeURIComponent(name)}/latest`, { signal: controller.signal });
        if (response.ok) {
          const metadata: { version?: unknown } | null = await response.json();
          if (typeof metadata?.version === "string") latest = metadata.version;
        }
      } catch {
        // The server can still resolve the package version when the owner adds it.
      } finally {
        clearTimeout(timer);
      }
      if (active) setVersion(latest);
    })();
    return () => { active = false; clearTimeout(timer); controller.abort(); };
  }, [name]);
  return <YStack gap="1"><Dim>Version</Dim><Value>{version}</Value></YStack>;
}

export function CommitLink({ commit }: { readonly commit: DependencyCommit }) {
  const [problem, setProblem] = useState<string>();
  // GitHub repository IDs use owner/name, and a commit is a hexadecimal object ID.
  const href = /^[\w-]+\/[\w.-]+$/.test(commit.repository) && ![".", ".."].includes(commit.repository.split("/")[1]!) &&
    /^[0-9a-f]{40}$/i.test(commit.commit) ? `https://github.com/${commit.repository}/commit/${commit.commit}` : undefined;
  const short = commit.commit.slice(0, 7);
  return <YStack gap="1">
    <Dim>Commit</Dim>
    <XStack gap="1" flexWrap="wrap">
      {href === undefined ? <Value>{short}</Value> : <Value role="link" tabIndex={0} cursor="pointer" textDecorationLine="underline"
        onPress={() => void Linking.openURL(href).then(() => setProblem(undefined), () => setProblem("Open failed"))}>{short}</Value>}
      <Value>{`· ${commit.repository}`}</Value>
    </XStack>
    {problem === undefined ? null : <ErrorText mt="0" text="left">{problem}</ErrorText>}
  </YStack>;
}
