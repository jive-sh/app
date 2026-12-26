import { hasData } from "../liveQueries";
import { accountStatusLabel } from "../connectorAccountStatus";
import { useRef, useState } from "react";
import { connectorKinds, disconnectConnection, installedConnectors, reassignRepositoryAccount, signsInHere, useConnectorKinds, useConnectorPackageNames, useConnectorRequestWarning, useOrganizationConnectorGroups, type Connector, type ConnectorAccount, type ConnectorGroups } from "../organizationConnectorsData";
import { useHoldRestart, withoutRestart } from "../appUpdate";
import { droppedResourcesText, enabledResources, offerGroups, requestedResources, resourceKey } from "../connectorResources";
import type { RequestedResource } from "../connectorResources";
import { addDependency, useDependencyAdditions, useInstallAvailability, type DependencyCommit } from "../organizationDependenciesData";
import { failureOf } from "../problem";
import type { Organization } from "../session";
import { ActionButton, Actions, ErrorText, Text, Value } from "../theme/components";
import { CheckboxRow, DenseRow, Dim, Row, RowLabel, RowName } from "../theme/rows";
import { BORDER_WIDTH, RADIUS_CONTROL, WEIGHT_STRONG } from "../theme/shape";
import { Spinner, XStack, YStack } from "../theme/tamagui";
import { CommitLink } from "./AddConnector";
import { ConnectorField } from "./ConnectorField";
import { ConnectorConnection } from "./ConnectorConnection";
import { ConnectorPasskeySetup } from "./ConnectorPasskeySetup";
import { NpmTrustedPublishing } from "./NpmTrustedPublishing";
import type { OrganizationPageProps } from "./organizationTabs";

/** The open connector is identified by its mount, or by its package before installation. */
export type ConnectorSelection = { readonly entryId?: string; readonly account?: string };

/** A connector on the Connectors tab: installed on the organization's server, or only published as `jive-connector-<system>`. */
type ConnectorEntry = { readonly id: string; readonly name: string; readonly packageName: string; readonly connector: Connector | undefined };

const connectorPackagePrefix = "jive-connector-";
const packageEntryId = (name: string) => `package:${name}`;

export function OrganizationConnectors({ organization, connectorSelection, onConnectorSelectionChange }: OrganizationPageProps) {
  const read = useOrganizationConnectorGroups({ organization });
  const abstracts = useConnectorKinds();
  const packages = useConnectorPackageNames();
  const error = read._tag === "Failed" ? read.error : abstracts._tag === "Failed" ? abstracts.error : packages._tag === "Failed" ? packages.error : undefined;
  if (error !== undefined) return <Row><ErrorText mt="0" text="left">{failureOf(error)}</ErrorText></Row>;
  if (!hasData(read) || !hasData(abstracts) || !hasData(packages)) return <Row items="center" borderBottomWidth={0}><Spinner color="color" /></Row>;
  const entries = connectorEntries({ groups: read.data, kinds: connectorKinds(abstracts.data), packages: packages.data });
  const selectedId = connectorSelection?.entryId;
  // The package entry disappears when installation adds a mount. Follow it only if the package identifies one entry.
  const installedForPackage = entries.filter(({ packageName }) => packageEntryId(packageName) === selectedId);
  const open = entries.find(({ id }) => id === selectedId)
    ?? (installedForPackage.length === 1 ? installedForPackage[0] : undefined);
  if (open === undefined) return <ConnectorList entries={entries} onOpen={onConnectorSelectionChange} />;
  return <ConnectorPage key={open.id} organization={organization} catalog={read.data} entry={open} account={connectorSelection?.account}
    onAccount={(account) => onConnectorSelectionChange({ entryId: open.id, account })}
    onBack={() => onConnectorSelectionChange({})} />;
}

/**
 * Every installed connector, and every published one-per-account-type connector the organization hasn't installed.
 * A package named for a provider kind and a system (`jive-connector-git-host-github`) is the layout before
 * jive-abstract-connector 0.10.0, which one connector per account type replaces, so the tab doesn't offer it.
 */
function connectorEntries(input: {
  readonly groups: ConnectorGroups;
  readonly kinds: ReadonlyArray<string>;
  readonly packages: ReadonlyArray<{ readonly name: string }>;
}): ReadonlyArray<ConnectorEntry> {
  const mounted = installedConnectors(input.groups);
  const installed = mounted.map((connector) => ({
    id: `mount:${connector.mount}`,
    name: mounted.some((other) => other.mount !== connector.mount && other.name === connector.name)
      ? `${connector.name} (${connector.mount})` : connector.name,
    packageName: connectorPackagePrefix + connector.system,
    connector,
  }));
  const published = input.packages.flatMap(({ name }) => {
    if (!name.startsWith(connectorPackagePrefix)) return [];
    const system = name.slice(connectorPackagePrefix.length);
    const perKind = input.kinds.some((kind) => system.startsWith(kind + "-"));
    return system === "" || perKind || mounted.some((connector) => connector.system === system)
      ? [] : [{ id: packageEntryId(name), name: system, packageName: name, connector: undefined }];
  });
  return [...installed, ...published].sort((a, b) => a.name.localeCompare(b.name));
}

/** What a connector with no account reads. One with accounts has a status for each. */
const withoutAccount = (connector: Connector | undefined) => connector === undefined ? "Not installed" : "Not connected";
const accountsOf = ({ connector }: ConnectorEntry): ReadonlyArray<ConnectorAccount> => connector === undefined ? [] : connector.connections;
const accountLabel = ({ accountName }: ConnectorAccount) => accountName ?? "Account";

/** Every connector, with each of its accounts and that account's status under it. */
function ConnectorList({ entries, onOpen }: { readonly entries: ReadonlyArray<ConnectorEntry>; readonly onOpen: (selection: ConnectorSelection) => void }) {
  if (entries.length === 0) return <Row><Dim>None</Dim></Row>;
  return <>{entries.map((entry) => {
    const accounts = accountsOf(entry);
    const state = withoutAccount(entry.connector);
    return <YStack key={entry.id} borderBottomWidth={1} borderColor="line-color">
      <XStack role="button" tabIndex={0} aria-label={accounts.length === 0 ? `Open ${entry.name}, ${state}` : `Open ${entry.name}`}
        onPress={() => onOpen({ entryId: entry.id })} cursor="pointer" px="4" minH={52} items="center" gap="3">
        <Text fontSize={16} flex={1}>{entry.name}</Text>
        <Dim>{accounts.length === 0 ? `${state} ›` : "›"}</Dim>
      </XStack>
      {accounts.map((account) => <XStack key={account.connectionId} role="button" tabIndex={0}
        aria-label={`Open ${entry.name} ${accountLabel(account)}, ${accountStatusLabel[account.status]}`}
        onPress={() => onOpen({ entryId: entry.id, account: account.connectionId })} cursor="pointer" pl="8" pr="4" minH={44} items="center" gap="3">
        <Text fontSize={15} flex={1} numberOfLines={1}>{accountLabel(account)}</Text>
        <Dim>{accountStatusLabel[account.status]} ›</Dim>
      </XStack>)}
    </YStack>;
  })}</>;
}

/**
 * One connector's page: the resource types it offers, grouped by provider, each a checkbox that starts unchecked. On a
 * connected connector, the types its connection already has are listed above them as Enabled, with no checkboxes.
 * Checking boxes shows what the new credential will be able to do, from the connector itself (`connectors:request`),
 * and each enabled type it would drop, with a button that signs in for exactly the checked types, replacing the
 * current credential when there is one.
 */
function ConnectorPage({ organization, catalog, entry, account: selectedAccount, onAccount, onBack }: {
  readonly organization: Organization;
  readonly catalog: ConnectorGroups;
  readonly entry: ConnectorEntry;
  readonly account: string | undefined;
  readonly onAccount: (account: string | undefined) => void;
  readonly onBack: () => void;
}) {
  const { connector } = entry;
  const [addingAccount, setAddingAccount] = useState(false);
  const account = addingAccount ? undefined
    : connector?.connections.find(({ connectionId }) => connectionId === selectedAccount) ?? connector?.connections[0];
  return <>
    <YStack px="4" pt="3" gap="1">
      <XStack role="link" tabIndex={0} aria-label="Back to Connectors" onPress={onBack} cursor="pointer" self="flex-start" minH={32} items="center">
        <Dim fontSize={15}>‹ Connectors</Dim>
      </XStack>
      <Text fontSize={22} fontWeight={WEIGHT_STRONG}>{entry.name}</Text>
      {accountsOf(entry).length === 0 ? <Dim fontSize={15}>{withoutAccount(connector)}</Dim> : null}
    </YStack>
    {connector === undefined
      ? <InstallConnector organization={organization} label={entry.name} name={entry.packageName} catalog={catalog} />
      : <>
        {account === undefined ? null : <ConnectorAccounts connector={connector} account={account} onChoose={(id) => { setAddingAccount(false); onAccount(id); }} />}
        {account?.setup.map((step) => <ConnectorPasskeySetup key={`${account.connectionId}/${step.rpId}`} organization={organization} connectorName={connector.name} connectionId={account.connectionId} passkeySetup={step} canConnect={catalog.canConnect} />)}
        <ResourceChoices key={account?.connectionId ?? "new"} organization={organization} connector={connector} account={account}
          canConnect={catalog.canConnect} onConnected={(connectionId) => { setAddingAccount(false); onAccount(connectionId); }} />
        {account?.resources && account.resources.length > 0 ? <YStack>
          <RowLabel>Connected resources</RowLabel>
          {account.resources.map(({ type, id, name }) => <DenseRow key={type + "/" + id}><Value>{name}</Value></DenseRow>)}
        </YStack> : null}
        {account === undefined ? null : <AccountActions organization={organization} catalog={catalog} connector={connector} account={account}
          onAddAccount={() => setAddingAccount(true)} />}
      </>}
  </>;
}

/** The connected account and its status, or each one with the shown one marked ✓ when the organization connected several. */
function ConnectorAccounts({ connector, account, onChoose }: {
  readonly connector: Connector;
  readonly account: ConnectorAccount;
  readonly onChoose: (connectionId: string) => void;
}) {
  if (connector.connections.length === 1) return <XStack borderBottomWidth={1} borderColor="line-color" px="4" py="3" gap="3" items="center">
    <Text fontSize={15} flex={1}>Account</Text>
    <Dim>{account.accountName === null ? accountStatusLabel[account.status] : `${account.accountName} · ${accountStatusLabel[account.status]}`}</Dim>
  </XStack>;
  return <>
    <RowLabel>Accounts</RowLabel>
    {connector.connections.map((connection) => <XStack key={connection.connectionId} role="radio" tabIndex={0} aria-checked={connection === account}
      aria-label={`${accountLabel(connection)}, ${accountStatusLabel[connection.status]}`} onPress={() => onChoose(connection.connectionId)} cursor="pointer"
      borderBottomWidth={1} borderColor="line-color" px="4" py="3" gap="3" items="center">
      <Text fontSize={15} flex={1}>{accountLabel(connection)}</Text>
      <Dim>{connection === account ? `✓ Shown · ${accountStatusLabel[connection.status]}` : accountStatusLabel[connection.status]}</Dim>
    </XStack>)}
  </>;
}

function ResourceChoices({ organization, connector, account, canConnect, onConnected }: {
  readonly organization: Organization;
  readonly connector: Connector;
  readonly account: ConnectorAccount | undefined;
  readonly canConnect: boolean;
  readonly onConnected: (connectionId: string) => void;
}) {
  const [checked, setChecked] = useState<ReadonlySet<string>>(() => new Set());
  const [signingInFor, setSigningInFor] = useState<ReadonlyArray<RequestedResource>>();
  useHoldRestart(signingInFor !== undefined || checked.size > 0);
  const offers = connector.offers;
  // A connector mounted without resource selection lists no offers; its sign-in asks for nothing and adds an account.
  const selectsResources = offers.length > 0;
  const enabled = enabledResources({ offers, enabled: account?.enabled ?? [] });
  const requested = signingInFor ?? requestedResources({ offers, checked });
  const warning = useConnectorRequestWarning({ organization, mount: connector.mount, requested: canConnect && selectsResources ? requested : undefined });
  const dropped = requested === undefined ? undefined : droppedResourcesText({ enabled, requested });
  const toggle = (key: string) => setChecked((before) => {
    const next = new Set(before);
    if (!next.delete(key)) next.add(key);
    return next;
  });
  const replacing = account !== undefined;
  const groupLabel = (name: string) => <RowLabel textTransform="uppercase" letterSpacing={0.8} pb="1">{name}</RowLabel>;
  if (!selectsResources) {
    // A working account has nothing to sign in for. One whose sign-in expired signs in again here.
    if (!canConnect || (account !== undefined && account.status !== "SignInExpired")) return null;
    return <YStack px="4" py="3" gap="3">
      {!signsInHere(connector) ? <Dim>Sign-in unavailable</Dim>
        : signingInFor !== undefined ? <ConnectorConnection organization={organization} mount={connector.mount} name={connector.name} declaration={connector.connect}
          requested={[]} fields={null} cancelLabel="Cancel" startAtOnce onCancel={() => setSigningInFor(undefined)}
          onConnected={(connectionId) => { setSigningInFor(undefined); onConnected(connectionId); }} />
        : <Actions>
          <ActionButton emphasis="primary" onPress={() => setSigningInFor([])}>{`Sign in to ${connector.name}`}</ActionButton>
        </Actions>}
    </YStack>;
  }
  return <>
    {replacing ? <YStack>
      {groupLabel("Enabled")}
      {enabled.length === 0 ? <Row><Dim>None</Dim></Row> : enabled.map((resource) => <XStack key={resourceKey(resource)} role="group" aria-label={`${resource.label}, ${resource.providerName}, enabled`}
        borderBottomWidth={1} borderColor="line-color" px="4" minH={48} items="center" gap="3">
        <Text fontSize={16} flex={1}>{resource.label}</Text>
        <Dim>{resource.providerName}</Dim>
      </XStack>)}
    </YStack> : null}
    {offerGroups(offers).map((group) => <YStack key={group.provider}>
      {groupLabel(replacing ? `New sign-in · ${group.name}` : group.name)}
      {group.offers.map((offer) => {
        const key = resourceKey(offer);
        return <CheckboxRow key={key} name={offer.label} checked={checked.has(key)} disabled={!canConnect || signingInFor !== undefined} onPress={() => toggle(key)} />;
      })}
    </YStack>)}
    {requested === undefined || !canConnect ? null : <YStack px="4" py="3" gap="3">
      <YStack borderWidth={BORDER_WIDTH} borderStyle="dashed" borderColor="border-color" rounded={RADIUS_CONTROL} p="3" gap="1">
        <Text fontSize={15} fontWeight={WEIGHT_STRONG}>{replacing ? "New token replaces the current one" : `${connector.name} will grant`}</Text>
        {hasData(warning) ? <Text fontSize={15}>{dropped === undefined ? warning.data.warning : `${warning.data.warning} ${dropped}`}</Text>
          : warning._tag === "Failed" ? <ErrorText mt="0" text="left">{failureOf(warning.error)}</ErrorText>
          : <Spinner color="color" self="flex-start" />}
      </YStack>
      {!signsInHere(connector) ? <Dim>Sign-in unavailable</Dim>
        : signingInFor !== undefined ? <ConnectorConnection organization={organization} mount={connector.mount} name={connector.name} declaration={connector.connect}
          requested={signingInFor} fields={null} cancelLabel="Cancel" startAtOnce onCancel={() => setSigningInFor(undefined)}
          onConnected={(connectionId) => { setSigningInFor(undefined); setChecked(new Set()); onConnected(connectionId); }} />
        : <Actions>
          <ActionButton emphasis="primary" disabled={!hasData(warning)} onPress={() => setSigningInFor(requested)}>
            {replacing ? "Create new token" : `Sign in to ${connector.name}`}
          </ActionButton>
        </Actions>}
    </YStack>}
  </>;
}

/** What else an owner does with a connected account: npm's trusted publishing, which repositories use it, another account, disconnecting. */
function AccountActions({ organization, catalog, connector, account, onAddAccount }: {
  readonly organization: Organization;
  readonly catalog: ConnectorGroups;
  readonly connector: Connector;
  readonly account: ConnectorAccount;
  readonly onAddAccount: () => void;
}) {
  const npmTrust = catalog.canConnect && organization.name === "jive-sh" && connector.system === "npm";
  const disconnect = catalog.canConnect ? () => disconnectConnection({ organization, connectionId: account.connectionId }) : undefined;
  const actions = <AccountManagement key={account.connectionId} connector={connector} account={account} disconnect={disconnect}
    onAddAccount={catalog.canConnect && signsInHere(connector) ? onAddAccount : undefined}
    reassign={catalog.canConnect ? (repositoryId) => reassignRepositoryAccount({ organization, mount: connector.mount, connectionId: account.connectionId, repositoryId }) : undefined} />;
  return npmTrust ? <NpmTrustedPublishing organization={organization} connectionId={account.connectionId}>{actions}</NpmTrustedPublishing> : actions;
}

function AccountManagement({ connector, account, disconnect, reassign, onAddAccount }: {
  readonly connector: Connector;
  readonly account: ConnectorAccount;
  readonly disconnect?: () => Promise<void>;
  readonly reassign?: (repositoryId: string) => Promise<void>;
  readonly onAddAccount?: () => void;
}) {
  const [working, setWorking] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [problem, setProblem] = useState<string>();
  if (disconnect === undefined && onAddAccount === undefined && connector.repositories === undefined) return null;
  return <YStack px="4" py="3" gap="3">
    {connector.repositories === undefined ? null : <YStack gap="1">
      <Dim>Used by</Dim>
      <Value>{connector.repositories.filter((repo) => repo.connectionId === account.connectionId).map(({ name }) => name).join(", ") || "None"}</Value>
      <RepositoryUsage key={account.connectionId} repositories={connector.repositories} connectionId={account.connectionId} reassign={reassign} />
    </YStack>}
    <Actions>
      {onAddAccount === undefined ? null : <ActionButton emphasis="secondary" size="small" onPress={onAddAccount}>+ Connect another account</ActionButton>}
      {disconnect === undefined ? null : working ? <Spinner color="color" /> : confirming ? <>
        <ActionButton emphasis="secondary" size="small" label={`Confirm disconnect ${connector.name}`} onPress={() => {
          setWorking(true);
          setProblem(undefined);
          void disconnect().catch((error) => setProblem(failureOf(error))).finally(() => { setWorking(false); setConfirming(false); });
        }}>Disconnect</ActionButton>
        <ActionButton emphasis="secondary" size="small" onPress={() => setConfirming(false)}>Cancel</ActionButton>
      </> : <ActionButton emphasis="secondary" size="small" label={`Disconnect ${connector.name}`} onPress={() => setConfirming(true)}>Disconnect</ActionButton>}
    </Actions>
    {problem === undefined ? null : <DenseRow><ErrorText mt="0" text="left">{problem}</ErrorText></DenseRow>}
  </YStack>;
}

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
  const addition = hasData(additions) ? additions.data.get(name) : undefined;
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
