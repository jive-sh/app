import { Array as Arr, Option } from "effect";
import { useRef, useState } from "react";
import { useHoldRestart, withoutRestart } from "../appUpdate";
import { accountStatusLabel } from "../connectorAccountStatus";
import { connectorKinds } from "../connectorKinds";
import { enabledResources, getDroppedResourcesText, getRequestedResources, offerGroups, resourceKey, type RequestedResource } from "../connectorResources";
import { dataOf, hasData, type LiveRead } from "../liveQueries";
import {
  disconnectConnection,
  getSignInHere,
  installedConnectors,
  reassignRepositoryAccount,
  useConnectorKinds,
  useConnectorPackageNames,
  useConnectorRequestWarning,
  useOrganizationConnectorGroups,
  type Connector,
  type ConnectorAccount,
  type ConnectorGroups,
  type RepositoryAccount,
} from "../organizationConnectorsData";
import { addDependency, useCanInstall, useDependencyAdditions, type DependencyCommit } from "../organizationDependenciesData";
import { formatFailure } from "../problem";
import type { Organization } from "../session";
import { Actions, ErrorText, PageButton, SmallButton, Text, Value } from "../theme/components";
import type { Content } from "../theme/content";
import { drawSome, RowProblem } from "../theme/drawSome";
import { CheckboxRow, DenseRow, Dim, Row, RowLabel } from "../theme/rows";
import { OUTLINE, RADIUS_CONTROL, WEIGHT_STRONG } from "../theme/shape";
import { Spinner, XStack, YStack } from "../theme/tamagui";
import { CommitLink } from "./AddConnector";
import { ConnectorSignIn } from "./ConnectorConnection";
import { ChoiceField } from "./ConnectorField";
import { ConnectorPasskeySetup } from "./ConnectorPasskeySetup";
import { ConnectorSshKeySetup } from "./ConnectorSshKeySetup";
import { NpmTrustedPublishing } from "./NpmTrustedPublishing";
import type { OrganizationTabProps } from "./organizationTabs";

/** The open connector, identified by its mount, or by its package before installation, and which of its accounts is shown. */
export interface ConnectorSelection {
  readonly maybeEntryId: Option.Option<string>;
  readonly maybeAccount: Option.Option<string>;
}
const NOTHING_OPEN: ConnectorSelection = { maybeEntryId: Option.none(), maybeAccount: Option.none() };

/** A connector on the Connectors tab: installed on the organization's server, or only published as `jive-connector-<system>`. */
interface ConnectorEntry {
  readonly id: string;
  readonly name: string;
  readonly packageName: string;
  readonly maybeConnector: Option.Option<Connector>;
}

const connectorPackagePrefix = "jive-connector-";
const packageEntryId = (name: string) => `package:${name}`;

const getError = <T,>(read: LiveRead<T>): Option.Option<Error> => (read._tag === "Failed" ? Option.some(read.error) : Option.none());

/** The entry a selection names, none for one that is gone. */
function getOpenEntry(entries: ReadonlyArray<ConnectorEntry>, selectedId: string): Option.Option<ConnectorEntry> {
  // The package entry disappears when installation adds a mount. Follow it only if the package identifies one entry.
  const installedForPackage = entries.filter(({ packageName }) => packageEntryId(packageName) === selectedId);
  return Option.orElse(
    Arr.findFirst(entries, ({ id }) => id === selectedId),
    () => (installedForPackage.length === 1 ? Arr.head(installedForPackage) : Option.none()),
  );
}

export function OrganizationConnectors({ organization, maybeConnectorSelection, onConnectorSelectionChange }: OrganizationTabProps) {
  const read = useOrganizationConnectorGroups({ organization, enabled: true });
  const abstracts = useConnectorKinds();
  const packages = useConnectorPackageNames();
  const maybeError = Option.firstSomeOf([getError(read), getError(abstracts), getError(packages)]);
  if (Option.isSome(maybeError))
    return (
      <Row>
        <ErrorText mt="0" text="left">
          {formatFailure(maybeError.value, "Couldn’t load connectors.")}
        </ErrorText>
      </Row>
    );
  if (!hasData(read) || !hasData(abstracts) || !hasData(packages))
    return (
      <Row items="center" borderBottomWidth={0}>
        <Spinner color="color" />
      </Row>
    );
  const entries = connectorEntries({ groups: read.data, kinds: connectorKinds(abstracts.data), packages: packages.data });
  const { maybeEntryId, maybeAccount } = Option.getOrElse(maybeConnectorSelection, () => NOTHING_OPEN);
  return Option.match(
    Option.flatMap(maybeEntryId, (id) => getOpenEntry(entries, id)),
    {
      onNone: () => <ConnectorList entries={entries} onOpen={onConnectorSelectionChange} />,
      onSome: (open) => (
        <ConnectorPage
          key={open.id}
          organization={organization}
          catalog={read.data}
          entry={open}
          maybeSelectedAccount={maybeAccount}
          onAccount={(account) => onConnectorSelectionChange({ maybeEntryId: Option.some(open.id), maybeAccount: Option.some(account) })}
          onBack={() => onConnectorSelectionChange(NOTHING_OPEN)}
        />
      ),
    },
  );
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
    name: mounted.some((other) => other.mount !== connector.mount && other.name === connector.name) ? `${connector.name} (${connector.mount})` : connector.name,
    packageName: connectorPackagePrefix + connector.system,
    maybeConnector: Option.some(connector),
  }));
  const published = input.packages.flatMap(({ name }) => {
    if (!name.startsWith(connectorPackagePrefix)) return [];
    const system = name.slice(connectorPackagePrefix.length);
    const perKind = input.kinds.some((kind) => system.startsWith(kind + "-"));
    return system === "" || perKind || mounted.some((connector) => connector.system === system)
      ? []
      : [{ id: packageEntryId(name), name: system, packageName: name, maybeConnector: Option.none() }];
  });
  return [...installed, ...published].sort((a, b) => a.name.localeCompare(b.name));
}

/** What a connector with no account reads. One with accounts has a status for each. */
const withoutAccount = ({ maybeConnector }: ConnectorEntry) => (Option.isNone(maybeConnector) ? "Not installed" : "Not connected");
const accountsOf = ({ maybeConnector }: ConnectorEntry): ReadonlyArray<ConnectorAccount> =>
  Option.match(maybeConnector, { onNone: () => [], onSome: ({ connections }) => connections });
const accountLabel = ({ maybeAccountName }: ConnectorAccount) => Option.getOrElse(maybeAccountName, () => "Account");

/** Every connector, with each of its accounts and that account's status under it. */
function ConnectorList({ entries, onOpen }: { readonly entries: ReadonlyArray<ConnectorEntry>; readonly onOpen: (selection: ConnectorSelection) => void }) {
  if (entries.length === 0)
    return (
      <Row>
        <Dim>None</Dim>
      </Row>
    );
  return (
    <>
      {entries.map((entry) => {
        const accounts = accountsOf(entry);
        const state = withoutAccount(entry);
        const maybeEntryId = Option.some(entry.id);
        return (
          <YStack key={entry.id} borderBottomWidth={1} borderColor="line-color">
            <XStack
              role="button"
              tabIndex={0}
              aria-label={accounts.length === 0 ? `Open ${entry.name}, ${state}` : `Open ${entry.name}`}
              onPress={() => onOpen({ maybeEntryId, maybeAccount: Option.none() })}
              cursor="pointer"
              px="4"
              minH={52}
              items="center"
              gap="3"
            >
              <Text fontSize={16} flex={1}>
                {entry.name}
              </Text>
              <Dim>{accounts.length === 0 ? `${state} ›` : "›"}</Dim>
            </XStack>
            {accounts.map((account) => (
              <XStack
                key={account.connectionId}
                role="button"
                tabIndex={0}
                aria-label={`Open ${entry.name} ${accountLabel(account)}, ${accountStatusLabel[account.status]}`}
                onPress={() => onOpen({ maybeEntryId, maybeAccount: Option.some(account.connectionId) })}
                cursor="pointer"
                pl="8"
                pr="4"
                minH={44}
                items="center"
                gap="3"
              >
                <Text fontSize={15} flex={1} numberOfLines={1}>
                  {accountLabel(account)}
                </Text>
                <Dim>{accountStatusLabel[account.status]} ›</Dim>
              </XStack>
            ))}
          </YStack>
        );
      })}
    </>
  );
}

/**
 * One connector's page: the resource types it offers, grouped by provider, each a checkbox that starts unchecked. On a
 * connected connector, the types its connection already has are listed above them as Enabled, with no checkboxes.
 * Checking boxes shows what the new credential will be able to do, from the connector itself (`connectors:request`),
 * and each enabled type it would drop, with a button that signs in for exactly the checked types, replacing the
 * current credential when there is one.
 */
function ConnectorPage({
  organization,
  catalog,
  entry,
  maybeSelectedAccount,
  onAccount,
  onBack,
}: {
  readonly organization: Organization;
  readonly catalog: ConnectorGroups;
  readonly entry: ConnectorEntry;
  readonly maybeSelectedAccount: Option.Option<string>;
  readonly onAccount: (account: string) => void;
  readonly onBack: () => void;
}) {
  const [addingAccount, setAddingAccount] = useState(false);
  const accounts = accountsOf(entry);
  const maybeShown = Option.orElse(
    Arr.findFirst(accounts, ({ connectionId }) => Option.contains(maybeSelectedAccount, connectionId)),
    () => Arr.head(accounts),
  );
  const maybeAccount = addingAccount ? Option.none() : maybeShown;
  const choose = (connectionId: string) => {
    setAddingAccount(false);
    onAccount(connectionId);
  };
  const installed = (connector: Connector) => (
    <>
      {drawSome(maybeAccount, (account) => (
        <>
          <ConnectorAccounts connector={connector} account={account} onChoose={choose} />
          {account.setup.map((step) =>
            step._tag === "OrganizationPasskey" ? (
              <ConnectorPasskeySetup
                key={`${account.connectionId}/${step.rpId}`}
                organization={organization}
                connectorName={connector.name}
                connectionId={account.connectionId}
                passkeySetup={step}
                canConnect={catalog.canConnect}
              />
            ) : (
              <ConnectorSshKeySetup
                key={`${account.connectionId}/${step.step}`}
                organization={organization}
                connectorName={connector.name}
                connectionId={account.connectionId}
                sshKeySetup={step}
                canConnect={catalog.canConnect}
              />
            ),
          )}
        </>
      ))}
      <ResourceChoices
        key={Option.match(maybeAccount, { onNone: () => "new", onSome: ({ connectionId }) => connectionId })}
        organization={organization}
        connector={connector}
        maybeAccount={maybeAccount}
        canConnect={catalog.canConnect}
        onConnected={choose}
      />
      {drawSome(maybeAccount, (account) => (
        <>
          {drawSome(
            Option.filter(account.maybeResources, (resources) => resources.length > 0),
            (resources) => (
              <YStack>
                <RowLabel>Connected resources</RowLabel>
                {resources.map(({ type, id, name }) => (
                  <DenseRow key={type + "/" + id}>
                    <Value>{name}</Value>
                  </DenseRow>
                ))}
              </YStack>
            ),
          )}
          <AccountActions organization={organization} catalog={catalog} connector={connector} account={account} onAddAccount={() => setAddingAccount(true)} />
        </>
      ))}
    </>
  );
  return (
    <>
      <YStack px="4" pt="3" gap="1">
        <XStack role="link" tabIndex={0} aria-label="Back to Connectors" onPress={onBack} cursor="pointer" self="flex-start" minH={32} items="center">
          <Dim fontSize={15}>‹ Connectors</Dim>
        </XStack>
        <Text fontSize={22} fontWeight={WEIGHT_STRONG}>
          {entry.name}
        </Text>
        {accounts.length === 0 && <Dim fontSize={15}>{withoutAccount(entry)}</Dim>}
      </YStack>
      {Option.match(entry.maybeConnector, {
        onNone: () => <InstallConnector organization={organization} label={entry.name} name={entry.packageName} catalog={catalog} />,
        onSome: installed,
      })}
    </>
  );
}

/** The connected account and its status, or each one with the shown one marked ✓ when the organization connected several. */
function ConnectorAccounts({
  connector,
  account,
  onChoose,
}: {
  readonly connector: Connector;
  readonly account: ConnectorAccount;
  readonly onChoose: (connectionId: string) => void;
}) {
  if (connector.connections.length === 1)
    return (
      <XStack borderBottomWidth={1} borderColor="line-color" px="4" py="3" gap="3" items="center">
        <Text fontSize={15} flex={1}>
          Account
        </Text>
        <Dim>{[...Option.toArray(account.maybeAccountName), accountStatusLabel[account.status]].join(" · ")}</Dim>
      </XStack>
    );
  return (
    <>
      <RowLabel>Accounts</RowLabel>
      {connector.connections.map((connection) => (
        <XStack
          key={connection.connectionId}
          role="radio"
          tabIndex={0}
          aria-checked={connection === account}
          aria-label={`${accountLabel(connection)}, ${accountStatusLabel[connection.status]}`}
          onPress={() => onChoose(connection.connectionId)}
          cursor="pointer"
          borderBottomWidth={1}
          borderColor="line-color"
          px="4"
          py="3"
          gap="3"
          items="center"
        >
          <Text fontSize={15} flex={1}>
            {accountLabel(connection)}
          </Text>
          <Dim>{connection === account ? `✓ Shown · ${accountStatusLabel[connection.status]}` : accountStatusLabel[connection.status]}</Dim>
        </XStack>
      ))}
    </>
  );
}

function ResourceChoices({
  organization,
  connector,
  maybeAccount,
  canConnect,
  onConnected,
}: {
  readonly organization: Organization;
  readonly connector: Connector;
  readonly maybeAccount: Option.Option<ConnectorAccount>;
  readonly canConnect: boolean;
  readonly onConnected: (connectionId: string) => void;
}) {
  const [checked, setChecked] = useState<ReadonlySet<string>>(() => new Set());
  /** What the sign-in under way asks for, none while there is none. */
  const [maybeSigningInFor, setSigningInFor] = useState(Option.none<ReadonlyArray<RequestedResource>>());
  const isSigningIn = Option.isSome(maybeSigningInFor);
  useHoldRestart(isSigningIn || checked.size > 0);
  const offers = connector.offers;
  // A connector mounted without resource selection lists no offers; its sign-in asks for nothing and adds an account.
  const selectsResources = offers.length > 0;
  const enabled = enabledResources({ offers, enabled: Option.match(maybeAccount, { onNone: () => [], onSome: (account) => account.enabled }) });
  const maybeRequested = Option.orElse(maybeSigningInFor, () => getRequestedResources({ offers, checked }));
  const warning = useConnectorRequestWarning({
    organization,
    mount: connector.mount,
    maybeRequested: Option.filter(maybeRequested, () => canConnect && selectsResources),
  });
  const toggle = (key: string) =>
    setChecked((before) => {
      const next = new Set(before);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  const replacing = Option.isSome(maybeAccount);
  const groupLabel = (name: string) => (
    <RowLabel textTransform="uppercase" letterSpacing={0.8} pb="1">
      {name}
    </RowLabel>
  );
  const stop = () => setSigningInFor(Option.none());
  /** The sign-in under way, or else the button that starts it. */
  const signIn = ({ button, onSignedIn }: { readonly button: Content; readonly onSignedIn: () => void }) =>
    Option.match(getSignInHere(connector), {
      onNone: () => <Dim>Sign-in unavailable</Dim>,
      onSome: (declaration) =>
        Option.match(maybeSigningInFor, {
          onNone: () => <Actions>{button}</Actions>,
          onSome: (requested) => (
            <ConnectorSignIn
              organization={organization}
              mount={connector.mount}
              name={connector.name}
              declaration={declaration}
              requested={requested}
              fields={<></>}
              cancelLabel="Cancel"
              startAtOnce
              onProgress={() => {}}
              onCancel={stop}
              onConnected={(connectionId) => {
                stop();
                onSignedIn();
                onConnected(connectionId);
              }}
            />
          ),
        }),
    });
  if (!selectsResources) {
    // A working account has nothing to sign in for. One whose sign-in expired signs in again here.
    if (!canConnect || Option.exists(maybeAccount, ({ status }) => status !== "SignInExpired")) return <></>;
    return (
      <YStack px="4" py="3" gap="3">
        {signIn({
          button: <PageButton emphasis="primary" onPress={() => setSigningInFor(Option.some([]))}>{`Sign in to ${connector.name}`}</PageButton>,
          onSignedIn: () => {},
        })}
      </YStack>
    );
  }
  const askFor = (requested: ReadonlyArray<RequestedResource>) => (
    <YStack px="4" py="3" gap="3">
      <YStack {...OUTLINE} borderStyle="dashed" borderColor="border-color" rounded={RADIUS_CONTROL} p="3" gap="1">
        <Text fontSize={15} fontWeight={WEIGHT_STRONG}>
          {replacing ? "New token replaces the current one" : `${connector.name} will grant`}
        </Text>
        {hasData(warning) ? (
          <Text fontSize={15}>{[warning.data.warning, ...Option.toArray(getDroppedResourcesText({ enabled, requested }))].join(" ")}</Text>
        ) : warning._tag === "Failed" ? (
          <ErrorText mt="0" text="left">
            {formatFailure(warning.error, "Couldn’t load requested permissions.")}
          </ErrorText>
        ) : (
          <Spinner color="color" self="flex-start" />
        )}
      </YStack>
      {signIn({
        button: (
          <PageButton emphasis="primary" disabled={!hasData(warning)} onPress={() => setSigningInFor(Option.some(requested))}>
            {replacing ? "Create new token" : `Sign in to ${connector.name}`}
          </PageButton>
        ),
        onSignedIn: () => setChecked(new Set()),
      })}
    </YStack>
  );
  return (
    <>
      {replacing && (
        <YStack>
          {groupLabel("Enabled")}
          {enabled.length === 0 ? (
            <Row>
              <Dim>None</Dim>
            </Row>
          ) : (
            enabled.map((resource) => (
              <XStack
                key={resourceKey(resource)}
                role="group"
                aria-label={`${resource.label}, ${resource.providerName}, enabled`}
                borderBottomWidth={1}
                borderColor="line-color"
                px="4"
                minH={48}
                items="center"
                gap="3"
              >
                <Text fontSize={16} flex={1}>
                  {resource.label}
                </Text>
                <Dim>{resource.providerName}</Dim>
              </XStack>
            ))
          )}
        </YStack>
      )}
      {offerGroups(offers).map((group) => (
        <YStack key={group.provider}>
          {groupLabel(replacing ? `New sign-in · ${group.name}` : group.name)}
          {group.offers.map((offer) => {
            const key = resourceKey(offer);
            return <CheckboxRow key={key} name={offer.label} checked={checked.has(key)} disabled={!canConnect || isSigningIn} onPress={() => toggle(key)} />;
          })}
        </YStack>
      ))}
      {drawSome(
        Option.filter(maybeRequested, () => canConnect),
        askFor,
      )}
    </>
  );
}

/** What else an owner does with a connected account: npm's trusted publishing, which repositories use it, another account, disconnecting. */
function AccountActions({
  organization,
  catalog,
  connector,
  account,
  onAddAccount,
}: {
  readonly organization: Organization;
  readonly catalog: ConnectorGroups;
  readonly connector: Connector;
  readonly account: ConnectorAccount;
  readonly onAddAccount: () => void;
}) {
  const { connectionId } = account;
  const npmTrust = catalog.canConnect && organization.name === "jive-sh" && connector.system === "npm";
  /** What only an owner may do. */
  const forOwner = <Action,>(action: Action): Option.Option<Action> => (catalog.canConnect ? Option.some(action) : Option.none());
  const actions = (
    <AccountManagement
      key={connectionId}
      connector={connector}
      account={account}
      maybeDisconnect={forOwner(() => disconnectConnection({ organization, connectionId }))}
      maybeAddAccount={Option.filter(forOwner(onAddAccount), () => Option.isSome(getSignInHere(connector)))}
      maybeReassign={forOwner((repositoryId: string) => reassignRepositoryAccount({ organization, mount: connector.mount, connectionId, repositoryId }))}
    />
  );
  return npmTrust ? (
    <NpmTrustedPublishing organization={organization} connectionId={connectionId}>
      {actions}
    </NpmTrustedPublishing>
  ) : (
    actions
  );
}

type Reassign = (repositoryId: string) => Promise<void>;

function AccountManagement({
  connector,
  account,
  maybeDisconnect,
  maybeReassign,
  maybeAddAccount,
}: {
  readonly connector: Connector;
  readonly account: ConnectorAccount;
  readonly maybeDisconnect: Option.Option<() => Promise<void>>;
  readonly maybeReassign: Option.Option<Reassign>;
  readonly maybeAddAccount: Option.Option<() => void>;
}) {
  const [working, setWorking] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [maybeProblem, setProblem] = useState(Option.none<string>());
  const { connectionId } = account;
  if (Option.isNone(maybeDisconnect) && Option.isNone(maybeAddAccount) && Option.isNone(connector.maybeRepositories)) return <></>;
  const usedBy = (repositories: ReadonlyArray<RepositoryAccount>) =>
    repositories
      .filter(({ maybeConnectionId }) => Option.contains(maybeConnectionId, connectionId))
      .map(({ name }) => name)
      .join(", ");
  const confirmDisconnect = (disconnect: () => Promise<void>) => (
    <>
      <SmallButton
        emphasis="secondary"
        aria-label={`Confirm disconnect ${connector.name}`}
        onPress={() => {
          setWorking(true);
          setProblem(Option.none());
          disconnect()
            .catch((error) => setProblem(Option.some(formatFailure(error, "Couldn’t disconnect this account."))))
            .finally(() => {
              setWorking(false);
              setConfirming(false);
            });
        }}
      >
        Disconnect
      </SmallButton>
      <SmallButton emphasis="secondary" onPress={() => setConfirming(false)}>
        Cancel
      </SmallButton>
    </>
  );
  return (
    <YStack px="4" py="3" gap="3">
      {drawSome(connector.maybeRepositories, (repositories) => (
        <YStack gap="1">
          <Dim>Used by</Dim>
          <Value>{usedBy(repositories) === "" ? "None" : usedBy(repositories)}</Value>
          <RepositoryUsage key={connectionId} repositories={repositories} connectionId={connectionId} maybeReassign={maybeReassign} />
        </YStack>
      ))}
      <Actions>
        {drawSome(maybeAddAccount, (addAccount) => (
          <SmallButton emphasis="secondary" onPress={addAccount}>
            + Connect another account
          </SmallButton>
        ))}
        {drawSome(maybeDisconnect, (disconnect) =>
          working ? (
            <Spinner color="color" />
          ) : confirming ? (
            confirmDisconnect(disconnect)
          ) : (
            <SmallButton emphasis="secondary" aria-label={`Disconnect ${connector.name}`} onPress={() => setConfirming(true)}>
              Disconnect
            </SmallButton>
          ),
        )}
      </Actions>
      {Option.isSome(maybeProblem) && (
        <DenseRow>
          <RowProblem maybeProblem={maybeProblem} />
        </DenseRow>
      )}
    </YStack>
  );
}

function InstallConnector({
  organization,
  label,
  name,
  catalog,
}: {
  readonly organization: Organization;
  readonly label: string;
  readonly name: string;
  readonly catalog: ConnectorGroups;
}) {
  const inFlight = useRef(false);
  const [busy, setBusy] = useState(false);
  const [maybeReceipt, setReceipt] = useState(Option.none<DependencyCommit>());
  const [maybeProblem, setProblem] = useState(Option.none<string>());
  const owner = catalog.canConnect;
  const availability = useCanInstall({ organization, maybeGroups: Option.some(catalog), enabled: owner });
  const additions = useDependencyAdditions({ organization, enabled: owner && availability.available });
  const maybeAddition = Option.flatMap(dataOf(additions), (newest) => Option.fromUndefinedOr(newest.get(name)));
  const maybeCommit: Option.Option<DependencyCommit> = Option.orElse(maybeAddition, () => maybeReceipt);
  const install = async () => {
    if (inFlight.current || !availability.available) return;
    inFlight.current = true;
    setBusy(true);
    setProblem(Option.none());
    try {
      setReceipt(Option.some(await withoutRestart(() => addDependency({ organization, name }))));
    } catch (error) {
      setProblem(Option.some(formatFailure(error, "Couldn’t install this connector.")));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };

  return (
    <YStack px="4" py="3" gap="2">
      {Option.match(maybeCommit, {
        onNone: () => (
          <>
            <Value>
              {label} isn’t installed in {organization.name}.
            </Value>
            {owner && (
              <Actions>
                <SmallButton
                  emphasis="primary"
                  disabled={!availability.available || busy}
                  onPress={() => {
                    install();
                  }}
                >
                  {busy ? "Installing…" : "+ Install connector"}
                </SmallButton>
              </Actions>
            )}
            {owner && !availability.available && <Dim>{availability.reason}</Dim>}
          </>
        ),
        onSome: (commit) => (
          <>
            <Value>{Option.exists(maybeAddition, ({ deployed }) => deployed) ? "Installed" : "Deploying"}</Value>
            <CommitLink commit={commit} />
          </>
        ),
      })}
      <RowProblem maybeProblem={maybeProblem} />
    </YStack>
  );
}

function RepositoryUsage({
  repositories,
  connectionId,
  maybeReassign,
}: {
  readonly repositories: ReadonlyArray<RepositoryAccount>;
  readonly connectionId: string;
  readonly maybeReassign: Option.Option<Reassign>;
}) {
  const [maybeSelected, select] = useState(Option.none<string>());
  const [working, setWorking] = useState(false);
  const [maybeProblem, setProblem] = useState(Option.none<string>());
  const alternatives = repositories.filter(({ maybeConnectionId }) => !Option.contains(maybeConnectionId, connectionId));
  const maybeChosen = Arr.findFirst(alternatives, ({ id }) => Option.contains(maybeSelected, id));
  const use = (reassign: Reassign, { id }: RepositoryAccount) => {
    setWorking(true);
    setProblem(Option.none());
    reassign(id)
      .then(
        () => select(Option.none()),
        (error) => setProblem(Option.some(formatFailure(error, "Couldn’t reassign this repository."))),
      )
      .finally(() => setWorking(false));
  };
  return (
    <YStack gap="2">
      {drawSome(
        Option.filter(maybeReassign, () => alternatives.length > 0),
        (reassign) => (
          <>
            <ChoiceField
              name="Use this account for"
              value={Option.match(maybeChosen, { onNone: () => "Choose a repository", onSome: ({ name }) => name })}
              maybeSelected={Option.map(maybeChosen, ({ id }) => id)}
              options={working ? [] : alternatives.map(({ id, name }) => ({ key: id, label: name }))}
              onChoose={(id) => {
                select(Option.some(id));
                setProblem(Option.none());
              }}
            />
            {drawSome(maybeChosen, (chosen) => (
              <Actions>
                <SmallButton emphasis="primary" disabled={working} onPress={() => use(reassign, chosen)}>
                  {working ? "Saving…" : "Use this account"}
                </SmallButton>
              </Actions>
            ))}
          </>
        ),
      )}
      <RowProblem maybeProblem={maybeProblem} />
    </YStack>
  );
}
