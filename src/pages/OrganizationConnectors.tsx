import { Array as Arr, Option } from "effect";
import { Linking } from "react-native";
import { useRef, useState } from "react";
import { useHoldRestart, withoutRestart } from "../appUpdate";
import { accountStatusLabel } from "../connectorAccountStatus";
import { connectorKinds } from "../connectorKinds";
import {
  defaultCheckedResourceKeys,
  enabledResourceGroups,
  enabledResources,
  formatNeededFor,
  formatResourcePermissionsLine,
  getDroppedResourcesText,
  getRequestedResources,
  providerResourceGroups,
  resourceKey,
  type RequestedResource,
} from "../connectorResources";
import { accountSignIn, connectionTypeLabel, connectorLabel, getConnectorInputs, type SignInOption } from "../connectorSignIn";
import { dataOf, hasData, type LiveRead } from "../liveQueries";
import {
  disconnectConnection,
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
  type UsedByItem,
} from "../organizationConnectorsData";
import { addDependency, useCanInstall, useDependencyAdditions, type DependencyCommit } from "../organizationDependenciesData";
import { formatFailure, userError } from "../problem";
import type { Organization } from "../session";
import { Actions, ErrorText, PageButton, SmallButton, Text, TextField, Value } from "../theme/components";
import { drawSome, RowProblem } from "../theme/drawSome";
import { CheckboxRow, DenseRow, Dim, Row, RowLabel } from "../theme/rows";
import { MONO_FAMILY, OUTLINE, RADIUS_CONTROL, WEIGHT_STRONG } from "../theme/shape";
import { Spinner, XStack, YStack } from "../theme/tamagui";
import { AccountSetup } from "./AccountSetup";
import { AccountStatusPill } from "./AccountStatusPill";
import { CommitLink } from "./AddConnector";
import { ConnectionTypeChoice, ConnectorSignIn } from "./ConnectorConnection";
import { ChoiceField } from "./ConnectorField";
import { NpmTrustedPublishing } from "./NpmTrustedPublishing";
import type { OrganizationTabProps } from "./organizationTabs";

/** Which screen inside a connector is open: its detail summary, adding a new connection, or modifying an existing account. */
export type ConnectorSubView =
  { readonly _tag: "Detail" } | { readonly _tag: "NewConnection" } | { readonly _tag: "ModifyConnection"; readonly connectionId: string };

/** The open connector, identified by its mount or package before installation, its URL slug, and which screen within it is shown. */
export interface ConnectorSelection {
  readonly maybeEntryId: Option.Option<string>;
  readonly maybeSlug: Option.Option<string>;
  readonly subView: ConnectorSubView;
}
const DETAIL_VIEW: ConnectorSubView = { _tag: "Detail" };
const NOTHING_OPEN: ConnectorSelection = { maybeEntryId: Option.none(), maybeSlug: Option.none(), subView: DETAIL_VIEW };

/** A connector on the Connectors tab: installed on the organization's server, or only published as `jive-connector-<system>`. */
interface ConnectorEntry {
  readonly id: string;
  /** Short URL identifier (`?connector=<slug>`): the connector mount when installed, or system name before installation. */
  readonly slug: string;
  readonly name: string;
  readonly packageName: string;
  readonly maybeConnector: Option.Option<Connector>;
}

const connectorPackagePrefix = "jive-connector-";
const packageEntryId = (name: string) => `package:${name}`;

const getError = <T,>(read: LiveRead<T>): Option.Option<Error> => (read._tag === "Failed" ? Option.some(read.error) : Option.none());

/** The entry a selection or `?connector=<slug>` deep link names, none for one that is gone. */
function getOpenEntry(entries: ReadonlyArray<ConnectorEntry>, selectedId: string): Option.Option<ConnectorEntry> {
  // The package entry disappears when installation adds a mount. Follow it only if the package identifies one entry.
  const installedForPackage = entries.filter(({ packageName }) => packageEntryId(packageName) === selectedId);
  if (selectedId.startsWith("package:")) {
    return Option.orElse(
      Arr.findFirst(entries, ({ id }) => id === selectedId),
      () => (installedForPackage.length === 1 ? Arr.head(installedForPackage) : Option.none()),
    );
  }
  const lowered = selectedId.toLowerCase();
  const bySystem = entries.filter(({ maybeConnector }) => Option.exists(maybeConnector, ({ system }) => system.toLowerCase() === lowered));
  return Option.firstSomeOf([
    Arr.findFirst(entries, ({ id }) => id === selectedId),
    Arr.findFirst(entries, ({ slug }) => slug === selectedId),
    Arr.findFirst(entries, ({ slug }) => slug.toLowerCase() === lowered),
    bySystem.length === 1 ? Arr.head(bySystem) : Option.none(),
    installedForPackage.length === 1 ? Arr.head(installedForPackage) : Option.none(),
  ]);
}

export function OrganizationConnectors({ organization, maybeConnectorSelection, onConnectorSelectionChange, onOpenWorkflow }: OrganizationTabProps) {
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
  const { maybeEntryId, subView } = Option.getOrElse(maybeConnectorSelection, () => NOTHING_OPEN);
  return Option.match(
    Option.flatMap(maybeEntryId, (id) => getOpenEntry(entries, id)),
    {
      onNone: () => <ConnectorList entries={entries} onOpen={onConnectorSelectionChange} />,
      onSome: (open) => (
        <ConnectorPage
          onOpenWorkflow={onOpenWorkflow}
          key={open.id}
          organization={organization}
          catalog={read.data}
          entry={open}
          subView={subView}
          onSubView={(next) => onConnectorSelectionChange({ maybeEntryId: Option.some(open.id), maybeSlug: Option.some(open.slug), subView: next })}
          onBack={() => onConnectorSelectionChange(NOTHING_OPEN)}
        />
      ),
    },
  );
}

/**
 * Every installed connector, and every published one-per-account-type connector the organization hasn't installed.
 * A package named for a provider kind and a system (`jive-connector-git-host-github`) is the layout before
 * jive-abstract-connector 0.10.0, which one connector per account type replaces, so the tab excludes it.
 */
function connectorEntries(input: {
  readonly groups: ConnectorGroups;
  readonly kinds: ReadonlyArray<string>;
  readonly packages: ReadonlyArray<{ readonly name: string }>;
}): ReadonlyArray<ConnectorEntry> {
  const mounted = installedConnectors(input.groups);
  const installed = mounted.map((connector) => ({
    id: `mount:${connector.mount}`,
    slug: connector.mount,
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
      : [{ id: packageEntryId(name), slug: system, name: system, packageName: name, maybeConnector: Option.none() }];
  });
  return [...installed, ...published].sort((a, b) => a.name.localeCompare(b.name));
}

/** What a connector with no account reads. One with accounts has a status for each. */
const withoutAccount = ({ maybeConnector }: ConnectorEntry) => (Option.isNone(maybeConnector) ? "Not installed" : "Not connected");
const accountsOf = ({ maybeConnector }: ConnectorEntry): ReadonlyArray<ConnectorAccount> =>
  Option.match(maybeConnector, { onNone: () => [], onSome: ({ connections }) => connections });
const accountLabel = ({ maybeAccountName }: ConnectorAccount) => Option.getOrElse(maybeAccountName, () => "Account");

function accountType(connector: Connector, account: ConnectorAccount): Option.Option<string> {
  if (!connector.connectHosts.includes("app")) return Option.some(connectionTypeLabel({ connectHosts: connector.connectHosts, maybeConnect: Option.none() }));
  return Option.map(accountSignIn(connector.connectOptions, account.maybeMethod), ({ label }) => label);
}

const unspecifiedType = (connector: Connector) => (connector.connectOptions.length > 1 ? "Not specified" : "Unavailable");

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
        const maybeSlug = Option.some(entry.slug);
        return (
          <YStack key={entry.id} borderBottomWidth={1} borderColor="line-color">
            <XStack
              role="button"
              tabIndex={0}
              aria-label={accounts.length === 0 ? `Open ${entry.name}, ${state}` : `Open ${entry.name}`}
              onPress={() => onOpen({ maybeEntryId, maybeSlug, subView: DETAIL_VIEW })}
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
            {accounts.map((account) => {
              const maybeType = Option.flatMap(entry.maybeConnector, (connector) => accountType(connector, account));
              return (
                <XStack
                  key={account.connectionId}
                  role="button"
                  tabIndex={0}
                  aria-label={`Open ${entry.name} ${accountLabel(account)}, ${accountStatusLabel[account.status]}`}
                  onPress={() => onOpen({ maybeEntryId, maybeSlug, subView: { _tag: "ModifyConnection", connectionId: account.connectionId } })}
                  cursor="pointer"
                  pl="8"
                  pr="4"
                  minH={44}
                  items="center"
                  gap="3"
                >
                  <XStack flex={1} minW={0} items="center" gap="1-5">
                    <Text fontSize={15} shrink={1} numberOfLines={1}>
                      {accountLabel(account)}
                    </Text>
                    {drawSome(maybeType, (type) => (
                      <Dim fontSize={13} shrink={0} numberOfLines={1}>{`· ${type}`}</Dim>
                    ))}
                  </XStack>
                  <Dim shrink={0}>{accountStatusLabel[account.status]} ›</Dim>
                </XStack>
              );
            })}
          </YStack>
        );
      })}
    </>
  );
}

/** Compact one-line breadcrumb header (`‹ Connectors / <Name>` or `‹ Connectors / <Name> / <Leaf>`). */
function ConnectorBreadcrumb({
  connectorName,
  maybeLeaf,
  onConnectors,
  onConnector,
}: {
  readonly connectorName: string;
  readonly maybeLeaf: Option.Option<string>;
  readonly onConnectors: () => void;
  readonly onConnector: () => void;
}) {
  return (
    <XStack px="4" py="2" borderBottomWidth={1} borderColor="line-color" items="center" gap="1-5" flexWrap="wrap">
      <XStack role="link" tabIndex={0} aria-label="Back to Connectors" onPress={onConnectors} cursor="pointer" minH={32} items="center">
        <Dim fontSize={14}>‹ Connectors</Dim>
      </XStack>
      <Dim fontSize={14} aria-hidden>
        /
      </Dim>
      {Option.match(maybeLeaf, {
        onNone: () => (
          <Text fontSize={14} fontWeight={WEIGHT_STRONG}>
            {connectorName}
          </Text>
        ),
        onSome: (leaf) => (
          <>
            <XStack role="link" tabIndex={0} aria-label={`Back to ${connectorName}`} onPress={onConnector} cursor="pointer" minH={32} items="center">
              <Dim fontSize={14}>{connectorName}</Dim>
            </XStack>
            <Dim fontSize={14} aria-hidden>
              /
            </Dim>
            <Text fontSize={14} fontWeight={WEIGHT_STRONG}>
              {leaf}
            </Text>
          </>
        ),
      })}
    </XStack>
  );
}

/**
 * Compact 3-state connector flow:
 * 1. Connector detail (`‹ Connectors / <Name>`): empty state + primary `Connect`, or connected account list + secondary `+ Add connection`.
 * 2. New connection (`‹ Connectors / <Name> / New connection`): connection type, declared inputs, provider-grouped permissions, `Connect` + `Cancel`.
 * 3. Modify connection (`‹ Connectors / <Name> / <Account>`): setup steps, connection type, permissions, connected resources / repository bindings, `Save & reconnect` + `Disconnect`.
 */
function ConnectorPage({
  onOpenWorkflow,
  organization,
  catalog,
  entry,
  subView,
  onSubView,
  onBack,
}: {
  readonly onOpenWorkflow: OrganizationTabProps["onOpenWorkflow"];
  readonly organization: Organization;
  readonly catalog: ConnectorGroups;
  readonly entry: ConnectorEntry;
  readonly subView: ConnectorSubView;
  readonly onSubView: (next: ConnectorSubView) => void;
  readonly onBack: () => void;
}) {
  const toDetail = () => onSubView(DETAIL_VIEW);
  if (Option.isNone(entry.maybeConnector)) {
    return (
      <>
        <ConnectorBreadcrumb connectorName={entry.name} maybeLeaf={Option.none()} onConnectors={onBack} onConnector={toDetail} />
        <InstallConnector organization={organization} label={entry.name} name={entry.packageName} catalog={catalog} />
      </>
    );
  }
  const connector = entry.maybeConnector.value;
  if (subView._tag === "NewConnection") {
    return (
      <>
        <ConnectorBreadcrumb connectorName={entry.name} maybeLeaf={Option.some("New connection")} onConnectors={onBack} onConnector={toDetail} />
        <ConnectorConnectionForm
          onOpenWorkflow={onOpenWorkflow}
          key="new"
          organization={organization}
          catalog={catalog}
          connector={connector}
          maybeAccount={Option.none()}
          onDone={toDetail}
          onCancel={toDetail}
        />
      </>
    );
  }
  if (subView._tag === "ModifyConnection") {
    const maybeAccount = Arr.findFirst(connector.connections, ({ connectionId }) => connectionId === subView.connectionId);
    if (Option.isSome(maybeAccount)) {
      const account = maybeAccount.value;
      return (
        <>
          <ConnectorBreadcrumb connectorName={entry.name} maybeLeaf={Option.some(accountLabel(account))} onConnectors={onBack} onConnector={toDetail} />
          <ConnectorConnectionForm
            onOpenWorkflow={onOpenWorkflow}
            key={account.connectionId}
            organization={organization}
            catalog={catalog}
            connector={connector}
            maybeAccount={Option.some(account)}
            onDone={toDetail}
            onCancel={toDetail}
          />
        </>
      );
    }
  }
  return (
    <>
      <ConnectorBreadcrumb connectorName={entry.name} maybeLeaf={Option.none()} onConnectors={onBack} onConnector={toDetail} />
      <ConnectorDetailView
        onOpenWorkflow={onOpenWorkflow}
        catalog={catalog}
        connector={connector}
        onAddConnection={() => onSubView({ _tag: "NewConnection" })}
        onModifyAccount={(connectionId) => onSubView({ _tag: "ModifyConnection", connectionId })}
      />
    </>
  );
}

/** Full-width provider-grouped permissions summary for one connected account on the connector detail view. */
function AccountPermissionsSummary({ connector, account }: { readonly connector: Connector; readonly account: ConnectorAccount }) {
  const groups = enabledResourceGroups({ resourcePermissions: connector.resourcePermissions, enabled: account.enabled });
  if (groups.length === 0) {
    return <Dim fontSize={13}>{connector.resourcePermissions.length === 0 ? "All connector permissions" : "None"}</Dim>;
  }
  return (
    <YStack gap="2">
      {groups.map((group) => (
        <YStack key={group.provider} gap="1">
          <Text fontFamily={MONO_FAMILY} fontSize={12} color="muted-color" fontWeight={WEIGHT_STRONG}>
            {group.provider}
          </Text>
          <YStack borderLeftWidth={2} borderColor="line-color" pl="2-5" gap="0-5">
            {group.resources.map((resource) => (
              <Text key={resourceKey(resource)} fontSize={13}>
                {formatResourcePermissionsLine(resource)}
              </Text>
            ))}
          </YStack>
        </YStack>
      ))}
    </YStack>
  );
}

/** Labels of resources, workflows, or repositories using an account (`account.usedBy`, falling back to repository pins on older org servers). */
function accountUsedBy(connector: Connector, account: ConnectorAccount): ReadonlyArray<string> {
  if (account.usedBy.length > 0) return account.usedBy;
  return Option.match(connector.maybeRepositories, {
    onNone: () => [],
    onSome: (repositories) => repositories.filter(({ maybeConnectionId }) => Option.contains(maybeConnectionId, account.connectionId)).map(({ name }) => name),
  });
}

type Usage = UsedByItem | { readonly kind: "text"; readonly label: string };

function usageItems(connector: Connector, account: ConnectorAccount): ReadonlyArray<Usage> {
  return Option.getOrElse(account.maybeUsedByItems, () =>
    accountUsedBy(connector, account).map((label): Usage =>
      /^[\w-]+\/(?!\.{1,2}$)[\w.-]+$/.test(label)
        ? { kind: "repository", label, repository: label, url: `https://github.com/${label}` }
        : { kind: "text", label },
    ),
  );
}

function repositoryUrl(item: Usage): Option.Option<string> {
  if (item.kind !== "repository") return Option.none();
  return Option.filter(
    Option.fromNullishOr(item.url),
    (url) =>
      /^https:\/\/[^/\s]/i.test(url) &&
      Option.exists(
        Option.liftThrowable((address: string) => new URL(address))(url),
        (parsed) => parsed.protocol === "https:" && parsed.username === "" && parsed.password === "",
      ),
  );
}

function UsedByList({ items, onOpenWorkflow }: { readonly items: ReadonlyArray<Usage>; readonly onOpenWorkflow: OrganizationTabProps["onOpenWorkflow"] }) {
  const [maybeProblem, setProblem] = useState(Option.none<string>());
  const openRepository = (url: string) => {
    Linking.openURL(url).then(
      () => setProblem(Option.none()),
      () =>
        setProblem(
          Option.some(userError("Couldn’t open this repository.", "Your device couldn’t open the link in a browser.", `Open ${url} in your browser.`)),
        ),
    );
  };
  return (
    <YStack>
      <XStack flexWrap="wrap">
        {items.map((item, index) => {
          const maybePress =
            item.kind === "workflow" ? Option.some(() => onOpenWorkflow(item.workflow)) : Option.map(repositoryUrl(item), (url) => () => openRepository(url));
          return (
            <XStack key={index} maxW="100%">
              {Option.match(maybePress, {
                onNone: () => <Value>{item.label}</Value>,
                onSome: (onPress) => (
                  <Value role="link" tabIndex={0} cursor="pointer" textDecorationLine="underline" onPress={onPress}>
                    {item.label}
                  </Value>
                ),
              })}
              {index < items.length - 1 && <Value>{", "}</Value>}
            </XStack>
          );
        })}
      </XStack>
      <RowProblem maybeProblem={maybeProblem} />
    </YStack>
  );
}

/** Connector detail screen: compact empty state or full list of connected accounts separated by dividers. */
function ConnectorDetailView({
  onOpenWorkflow,
  catalog,
  connector,
  onAddConnection,
  onModifyAccount,
}: {
  readonly onOpenWorkflow: OrganizationTabProps["onOpenWorkflow"];
  readonly catalog: ConnectorGroups;
  readonly connector: Connector;
  readonly onAddConnection: () => void;
  readonly onModifyAccount: (connectionId: string) => void;
}) {
  const canSignIn = catalog.canConnect && connector.connectOptions.length > 0;
  if (connector.connections.length === 0) {
    return (
      <YStack px="4" py="3" gap="3">
        <Dim>No accounts connected.</Dim>
        {catalog.canConnect && !canSignIn && <Dim>Sign-in unavailable</Dim>}
        {canSignIn && (
          <PageButton emphasis="primary" onPress={onAddConnection}>
            Connect
          </PageButton>
        )}
      </YStack>
    );
  }
  return (
    <YStack>
      {connector.connections.map((account) => {
        const usedBy = usageItems(connector, account);
        return (
          <YStack key={account.connectionId} borderBottomWidth={1} borderColor="line-color">
            <XStack
              role="button"
              tabIndex={0}
              aria-label={`${accountLabel(account)}, ${accountStatusLabel[account.status]}`}
              onPress={() => onModifyAccount(account.connectionId)}
              cursor="pointer"
              px="4"
              py="3"
              gap="3"
              items="flex-start"
            >
              <YStack flex={1} minW={0} gap="1-5">
                <XStack items="center" justify="space-between" flexWrap="wrap" gap="2">
                  <XStack items="center" gap="1-5" flexWrap="wrap">
                    <Dim fontSize={13}>Connection type:</Dim>
                    <Text fontSize={14} fontWeight={WEIGHT_STRONG}>
                      {Option.getOrElse(accountType(connector, account), () => unspecifiedType(connector))}
                    </Text>
                  </XStack>
                  <AccountStatusPill status={account.status} />
                </XStack>
                <XStack items="center" gap="1-5">
                  <Dim fontSize={13}>Account:</Dim>
                  <Text fontSize={14} flex={1} numberOfLines={1}>
                    {accountLabel(account)}
                  </Text>
                </XStack>
                <YStack gap="1">
                  <Dim fontSize={13}>Permissions</Dim>
                  <AccountPermissionsSummary connector={connector} account={account} />
                </YStack>
              </YStack>
              <Dim fontSize={16} aria-hidden>
                ›
              </Dim>
            </XStack>
            {drawSome(
              Option.filter(account.maybeResources, (resources) => resources.length > 0),
              (resources) => (
                <YStack px="4" pb="2-5" gap="0-5">
                  <Dim fontSize={12}>Connected resources</Dim>
                  <Text fontSize={13}>{resources.map(({ name }) => name).join(", ")}</Text>
                </YStack>
              ),
            )}
            {usedBy.length > 0 && (
              <YStack px="4" pb="2-5" gap="0-5">
                <Dim fontSize={12}>Used by</Dim>
                <UsedByList items={usedBy} onOpenWorkflow={onOpenWorkflow} />
              </YStack>
            )}
          </YStack>
        );
      })}
      {canSignIn && (
        <YStack px="4" py="3">
          <PageButton emphasis="secondary" onPress={onAddConnection}>
            + Add connection
          </PageButton>
        </YStack>
      )}
    </YStack>
  );
}

/**
 * Dedicated screen for adding a new connection or modifying an existing account:
 * shows connection type (and any connector-declared inputs), provider-grouped permission checkboxes (on New connection,
 * permissions with `neededFor.length > 0` start pre-checked; on Modify, enabled permissions start checked), the
 * `connectors:request` scope/replacement warning, and bottom actions. An existing account's setup comes first (`AccountSetup`).
 */
function ConnectorConnectionForm({
  onOpenWorkflow,
  organization,
  catalog,
  connector,
  maybeAccount,
  onDone,
  onCancel,
}: {
  readonly onOpenWorkflow: OrganizationTabProps["onOpenWorkflow"];
  readonly organization: Organization;
  readonly catalog: ConnectorGroups;
  readonly connector: Connector;
  readonly maybeAccount: Option.Option<ConnectorAccount>;
  readonly onDone: () => void;
  readonly onCancel: () => void;
}) {
  const resourcePermissions = connector.resourcePermissions;
  const selectsResources = resourcePermissions.length > 0;
  const enabled = enabledResources({
    resourcePermissions,
    enabled: Option.match(maybeAccount, { onNone: () => [], onSome: (account) => account.enabled }),
  });
  const declaredKeys = new Set(resourcePermissions.map(resourceKey));
  const enabledKeys = new Set(enabled.map(resourceKey).filter((key) => declaredKeys.has(key)));
  const [checked, setChecked] = useState<ReadonlySet<string>>(() =>
    Option.isNone(maybeAccount) ? defaultCheckedResourceKeys(resourcePermissions) : new Set(enabledKeys),
  );
  const [maybeChoice, setChoice] = useState(Option.none<string>());
  const [inputValues, setInputValues] = useState<ReadonlyMap<string, string>>(() => new Map());
  const [maybeSigningIn, setSigningIn] = useState(
    Option.none<{ readonly option: SignInOption; readonly requested: ReadonlyArray<RequestedResource>; readonly inputs: Record<string, string> }>(),
  );
  const [disconnecting, setDisconnecting] = useState(false);
  const [confirmingDisconnect, setConfirmingDisconnect] = useState(false);
  const [maybeProblem, setProblem] = useState(Option.none<string>());

  const isSigningIn = Option.isSome(maybeSigningIn);
  const replacing = Option.isSome(maybeAccount);
  const permissionsChanged = replacing && (checked.size !== enabledKeys.size || [...checked].some((key) => !enabledKeys.has(key)));
  const inputsChanged = [...inputValues.values()].some((value) => value !== "");
  useHoldRestart(isSigningIn || (replacing ? permissionsChanged : checked.size > 0) || inputsChanged);
  const showWarning = !replacing || permissionsChanged || inputsChanged || maybeAccount.value.status === "SignInExpired";

  const { canConnect } = catalog;
  const options = connector.connectOptions;
  const maybeKnown = Option.flatMap(maybeAccount, (account) => accountSignIn(options, account.maybeMethod));
  const canChoose = canConnect && options.length > 1 && Option.isNone(maybeKnown);
  const maybeSignIn = Option.firstSomeOf([
    Option.map(maybeSigningIn, ({ option }) => option),
    maybeKnown,
    Arr.findFirst(options, ({ id }) => Option.contains(maybeChoice, id)),
    Arr.head(options),
  ]);
  const maybeRequested = Option.orElse(
    Option.map(maybeSigningIn, ({ requested }) => requested),
    () => getRequestedResources({ resourcePermissions, checked }),
  );
  const warning = useConnectorRequestWarning({
    organization,
    mount: connector.mount,
    maybeMethod: Option.flatMap(maybeSignIn, ({ maybeMethod }) => maybeMethod),
    maybeRequested: Option.filter(maybeRequested, () => canConnect && selectsResources && Option.isSome(maybeSignIn)),
  });

  const toggle = (key: string) =>
    setChecked((before) => {
      const next = new Set(before);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  const updateInput = (name: string, value: string) => {
    setInputValues((before) => new Map(before).set(name, value));
    setProblem(Option.none());
  };

  const startConnect = (declaration: SignInOption) => {
    const requested = selectsResources ? Option.getOrElse(maybeRequested, () => []) : [];
    if (selectsResources && requested.length === 0) return;
    const maybeInputs = getConnectorInputs(declaration.inputs, inputValues);
    if (Option.isNone(maybeInputs)) {
      setProblem(
        Option.some(
          userError(`Couldn’t start ${connector.name} sign-in.`, "One or more required fields are missing.", "Fill in every required field and try again."),
        ),
      );
      return;
    }
    setProblem(Option.none());
    setSigningIn(Option.some({ option: declaration, requested, inputs: maybeInputs.value }));
  };

  const confirmDisconnect = (account: ConnectorAccount) => {
    setDisconnecting(true);
    setProblem(Option.none());
    disconnectConnection({ organization, connectionId: account.connectionId })
      .then(
        () => {
          onDone();
        },
        (error) => {
          setProblem(Option.some(formatFailure(error, "Couldn’t disconnect this account.")));
        },
      )
      .finally(() => {
        setDisconnecting(false);
        setConfirmingDisconnect(false);
      });
  };

  const connectDisabled = selectsResources && (Option.isNone(maybeRequested) || !hasData(warning));
  const maybeType = Option.match(maybeAccount, {
    onSome: (account) => accountType(connector, account),
    onNone: () => Option.map(maybeSignIn, ({ label }) => label),
  });
  const maybeDeclaredInputs = Option.filter(maybeSignIn, ({ inputs }) => inputs.length > 0 && canConnect);

  return (
    <YStack>
      {drawSome(maybeAccount, (account) => (
        <AccountSetup
          organization={organization}
          connectorName={connector.name}
          account={account}
          canConnect={canConnect}
          signInAgain={{ isOffered: Option.isSome(maybeSignIn), selectsPermissions: selectsResources, isUnderWay: isSigningIn }}
        />
      ))}
      {Option.match(maybeSigningIn, {
        onSome: (signingIn) => (
          <YStack px="4" py="3" gap="3">
            <ConnectorSignIn
              organization={organization}
              mount={connector.mount}
              name={connector.name}
              declaration={signingIn.option}
              maybeMethod={signingIn.option.maybeMethod}
              requested={signingIn.requested}
              maybeInitialInputs={Option.some(signingIn.inputs)}
              fields={<></>}
              cancelLabel="Cancel"
              startAtOnce
              onProgress={() => {}}
              onCancel={() => setSigningIn(Option.none())}
              onConnected={() => {
                setSigningIn(Option.none());
                setChecked(new Set());
                onDone();
              }}
            />
          </YStack>
        ),
        onNone: () => (
          <>
            <YStack px="4" py="3" borderBottomWidth={1} borderColor="line-color" gap="2">
              <XStack items="center" justify="space-between" flexWrap="wrap" gap="2">
                {canChoose && Option.isSome(maybeSignIn) ? (
                  <YStack flex={1} minW={0} gap="1">
                    <ConnectionTypeChoice
                      options={options}
                      selected={maybeSignIn.value}
                      onChoose={(id) => {
                        if (id === maybeSignIn.value.id) return;
                        setChoice(Option.some(id));
                        setInputValues(new Map());
                        setProblem(Option.none());
                      }}
                    />
                  </YStack>
                ) : (
                  <XStack items="center" gap="1-5" flexWrap="wrap">
                    <Dim fontSize={13}>Connection type:</Dim>
                    <Text fontSize={14} fontWeight={WEIGHT_STRONG}>
                      {Option.getOrElse(maybeType, () => unspecifiedType(connector))}
                    </Text>
                  </XStack>
                )}
                {Option.exists(maybeAccount, ({ status }) => status === "SignInExpired") && <AccountStatusPill status="SignInExpired" />}
              </XStack>
              {canConnect && Option.isNone(maybeSignIn) && <Dim>Sign-in unavailable</Dim>}
              {drawSome(maybeDeclaredInputs, ({ inputs }) => (
                <YStack gap="2" pt="1">
                  {inputs.map(({ name, input }) => {
                    const label = connectorLabel(name);
                    const maybeValue = Option.fromUndefinedOr(inputValues.get(name));
                    return input._tag === "Choice" ? (
                      <ChoiceField
                        key={name}
                        name={label}
                        value={Option.getOrElse(maybeValue, () => `Choose ${label.toLowerCase()}`)}
                        maybeSelected={maybeValue}
                        options={input.options.map((option) => ({ key: option, label: option }))}
                        onChoose={(value) => updateInput(name, value)}
                      />
                    ) : (
                      <YStack key={name} gap="1">
                        <Dim>{label}</Dim>
                        <TextField
                          aria-label={label}
                          value={Option.getOrElse(maybeValue, () => "")}
                          onChangeText={(value: string) => updateInput(name, value)}
                        />
                      </YStack>
                    );
                  })}
                </YStack>
              ))}
            </YStack>

            {selectsResources && (
              <YStack>
                <RowLabel pb="1">Permissions</RowLabel>
                {providerResourceGroups(resourcePermissions).map((group) => (
                  <YStack key={group.provider} pt="2">
                    <Text fontFamily={MONO_FAMILY} fontSize={12} color="muted-color" fontWeight={WEIGHT_STRONG} px="4" py="1">
                      {group.provider}
                    </Text>
                    <YStack ml="4" borderLeftWidth={2} borderColor="line-color">
                      {group.resources.map((resource) => {
                        const key = resourceKey(resource);
                        return (
                          <CheckboxRow
                            key={key}
                            name={resource.label}
                            maybeDetail={resource.permissions.length > 0 ? Option.some(resource.permissions.join(", ")) : Option.none()}
                            maybeNote={formatNeededFor(resource.neededFor)}
                            maybeBadge={replacing && enabledKeys.has(key) ? Option.some("Enabled") : Option.none()}
                            checked={checked.has(key)}
                            disabled={!canConnect || isSigningIn}
                            onPress={() => toggle(key)}
                          />
                        );
                      })}
                    </YStack>
                  </YStack>
                ))}
              </YStack>
            )}

            {drawSome(
              Option.filter(maybeRequested, () => selectsResources && canConnect && showWarning),
              (requested) => (
                <YStack px="4" pt="3">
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
                </YStack>
              ),
            )}

            {drawSome(maybeAccount, (account) => (
              <AccountBindings onOpenWorkflow={onOpenWorkflow} organization={organization} catalog={catalog} connector={connector} account={account} />
            ))}

            <YStack px="4" py="3" gap="2">
              <RowProblem maybeProblem={maybeProblem} />
              {Option.match(maybeAccount, {
                onNone: () => (
                  <>
                    {drawSome(
                      Option.filter(maybeSignIn, () => canConnect),
                      (declaration) => (
                        <PageButton emphasis="primary" disabled={connectDisabled} onPress={() => startConnect(declaration)}>
                          Connect
                        </PageButton>
                      ),
                    )}
                    <PageButton emphasis="secondary" onPress={onCancel}>
                      Cancel
                    </PageButton>
                  </>
                ),
                onSome: (account) =>
                  canConnect ? (
                    <>
                      {drawSome(maybeSignIn, (declaration) => (
                        <PageButton emphasis="primary" disabled={connectDisabled} onPress={() => startConnect(declaration)}>
                          Save & reconnect
                        </PageButton>
                      ))}
                      {disconnecting ? (
                        <Spinner color="color" self="center" />
                      ) : confirmingDisconnect ? (
                        <>
                          <PageButton emphasis="danger" aria-label={`Confirm disconnect ${connector.name}`} onPress={() => confirmDisconnect(account)}>
                            Disconnect
                          </PageButton>
                          <PageButton emphasis="secondary" onPress={() => setConfirmingDisconnect(false)}>
                            Cancel
                          </PageButton>
                        </>
                      ) : (
                        <PageButton emphasis="danger" aria-label={`Disconnect ${connector.name}`} onPress={() => setConfirmingDisconnect(true)}>
                          Disconnect
                        </PageButton>
                      )}
                    </>
                  ) : (
                    <></>
                  ),
              })}
            </YStack>
          </>
        ),
      })}
    </YStack>
  );
}

/** Connected resources, repository usage / reassignment, and npm trusted publishing for one account. */
function AccountBindings({
  onOpenWorkflow,
  organization,
  catalog,
  connector,
  account,
}: {
  readonly onOpenWorkflow: OrganizationTabProps["onOpenWorkflow"];
  readonly organization: Organization;
  readonly catalog: ConnectorGroups;
  readonly connector: Connector;
  readonly account: ConnectorAccount;
}) {
  const { connectionId } = account;
  const npmTrust = catalog.canConnect && organization.name === "jive-sh" && connector.system === "npm";
  const maybeReassign: Option.Option<Reassign> = catalog.canConnect
    ? Option.some((repositoryId: string) => reassignRepositoryAccount({ organization, mount: connector.mount, connectionId, repositoryId }))
    : Option.none();
  const usedBy = usageItems(connector, account);
  const bindings = (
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
      {(usedBy.length > 0 || Option.isSome(connector.maybeRepositories)) && (
        <YStack px="4" py="3" gap="1" borderBottomWidth={1} borderColor="line-color">
          <Dim>Used by</Dim>
          {usedBy.length === 0 ? <Value>None</Value> : <UsedByList items={usedBy} onOpenWorkflow={onOpenWorkflow} />}
          {drawSome(connector.maybeRepositories, (repositories) => (
            <RepositoryUsage key={connectionId} repositories={repositories} connectionId={connectionId} maybeReassign={maybeReassign} />
          ))}
        </YStack>
      )}
    </>
  );
  return npmTrust ? (
    <NpmTrustedPublishing organization={organization} connectionId={connectionId}>
      {bindings}
    </NpmTrustedPublishing>
  ) : (
    bindings
  );
}

type Reassign = (repositoryId: string) => Promise<void>;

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
