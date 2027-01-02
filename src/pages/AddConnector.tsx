import { Array as Arr, Option, pipe } from "effect";
import { dataOf, hasData } from "../liveQueries";
import { useRef, useState } from "react";
import { Linking } from "react-native";
import { withoutRestart } from "../appUpdate";
import { connectorKinds } from "../connectorKinds";
import { connectorPackagePrefix, getOfferedSystem, useConnectorRecords } from "../connectorPackages";
import { defaultCheckedResourceKeys, getRequestedResources, getUnmetNeedsTexts, withWorkflowNeeds, type WorkflowNeed } from "../connectorResources";
import type { SignInOption } from "../connectorSignIn";
import { ignore } from "../ignore";
import { useConnectorIndex, useConnectorRequestWarning, type Connector } from "../organizationConnectorsData";
import { addDependency, useDependencyAdditions, type DependencyCommit, type InstallAvailability } from "../organizationDependenciesData";
import { formatFailure, userError } from "../problem";
import type { Organization } from "../session";
import { Actions, ErrorText, NotTrustedLabel, SmallButton, Value } from "../theme/components";
import type { Content } from "../theme/content";
import { drawSome, RowProblem } from "../theme/drawSome";
import { Dim, RowName } from "../theme/rows";
import { Spinner, XStack, YStack } from "../theme/tamagui";
import { ConnectionTypeChoice, ConnectorSignIn } from "./ConnectorConnection";
import { ChoiceField } from "./ConnectorField";
import { ConnectorPermissions } from "./ConnectorPermissions";

/** A connector of the chosen kind, as the page offers it. */
interface OfferedConnector {
  readonly id: string;
  readonly packageName: string;
  readonly label: string;
  /** None until the organization's server runs it. */
  readonly maybeConnector: Option.Option<Connector>;
  /** npm's newest version, shown for one to install. The organization's server resolves and pins the version at commit time. */
  readonly maybeVersion: Option.Option<string>;
}

/** Every installed connector of a kind. Two for one system, each mounted under its own name, are told apart by those names. */
const installedOffers = (connectors: ReadonlyArray<Connector>): ReadonlyArray<OfferedConnector> =>
  connectors.map((connector) => {
    const { mount, system } = connector;
    return {
      id: mount,
      packageName: connectorPackagePrefix + system,
      label: connectors.some((other) => other.mount !== mount && other.system === system) ? `${system} (${mount})` : system,
      maybeConnector: Option.some(connector),
      maybeVersion: Option.none(),
    };
  });

/** What to say when npm didn't tell what some of the connectors provide, so one of them may be missing from the list. */
function getUnreadText({ unread, listed }: { readonly unread: ReadonlyArray<string>; readonly listed: number }): string {
  const recoveryAction = "Check your internet connection, then go back and try again.";
  return unread.length === listed
    ? userError("Couldn’t check which connectors you can install.", "npm didn’t return their details.", recoveryAction)
    : userError("Couldn’t check every connector you can install.", `npm didn’t return the details of ${unread.join(", ")}.`, recoveryAction);
}

/** No account is being replaced here, so none of its resource types is marked as one it has. */
const NONE_ENABLED: ReadonlySet<string> = new Set();

/** An installed connector's sign-in, which asks for the checked resource types. Those something needs start checked, as on the Connectors tab. */
function InstalledConnectorSignIn({
  organization,
  connector,
  declaration,
  needs,
  fields,
  cancelLabel,
  onCancel,
  onConnected,
}: {
  readonly organization: Pick<Organization, "name" | "convexServer">;
  readonly connector: Connector;
  readonly declaration: SignInOption;
  readonly needs: ReadonlyArray<WorkflowNeed>;
  readonly fields: Content;
  readonly cancelLabel: string;
  readonly onCancel: () => void;
  readonly onConnected: (connectionId: string) => void;
}) {
  const resourcePermissions = withWorkflowNeeds({ resourcePermissions: connector.resourcePermissions, needs });
  // A connector mounted without resource selection lists no resource permissions, and its sign-in asks for none.
  const selectsResources = resourcePermissions.length > 0;
  const [checked, setChecked] = useState<ReadonlySet<string>>(() => defaultCheckedResourceKeys(resourcePermissions));
  const maybeRequested = getRequestedResources({ resourcePermissions, checked });
  const warning = useConnectorRequestWarning({ organization, mount: connector.mount, maybeMethod: declaration.maybeMethod, maybeRequested });
  return (
    <ConnectorSignIn
      key={declaration.id}
      maybeMethod={declaration.maybeMethod}
      organization={organization}
      mount={connector.mount}
      name={connector.system}
      declaration={declaration}
      requested={Option.getOrElse(maybeRequested, () => [])}
      ready={!selectsResources || (Option.isSome(maybeRequested) && hasData(warning))}
      maybeInitialInputs={Option.none()}
      startAtOnce={false}
      fields={
        <>
          {fields}
          {selectsResources && <Dim>Permissions</Dim>}
          <ConnectorPermissions
            resourcePermissions={resourcePermissions}
            checked={checked}
            enabledKeys={NONE_ENABLED}
            disabled={false}
            onChange={setChecked}
            maybeGrant={Option.map(maybeRequested, () => ({ title: `${connector.name} will grant`, warning, maybeDropped: Option.none() }))}
          />
          {getUnmetNeedsTexts({ resourcePermissions, needs, checked }).map((text) => (
            <NotTrustedLabel key={text} fontSize={13}>{`⚠ ${text}`}</NotTrustedLabel>
          ))}
        </>
      }
      cancelLabel={cancelLabel}
      onProgress={() => {}}
      onCancel={onCancel}
      onConnected={onConnected}
    />
  );
}

/** An installed connector goes straight to sign-in, and a published one through a commit and deployment first. */
export function AddConnector({
  organization,
  groups,
  initialKind,
  needs,
  cancelLabel,
  onConnected,
  onCancel,
  availability,
}: {
  readonly organization: Pick<Organization, "name" | "convexServer">;
  readonly groups: ReadonlyArray<{ readonly kind: string; readonly connectors: ReadonlyArray<Connector> }>;
  readonly initialKind: string;
  /** What the workflow being set up needs of its connectors, whichever kind is chosen. */
  readonly needs: ReadonlyArray<WorkflowNeed>;
  readonly onConnected: (kind: string, connectionId: string) => void;
  readonly cancelLabel: string;
  readonly onCancel: () => void;
  readonly availability: InstallAvailability;
}) {
  const [kind, setKind] = useState(initialKind);
  const [maybeChosenId, setChosenId] = useState(Option.none<string>());
  const [maybeMethod, setMethod] = useState(Option.none<string>());
  const [adding, setAdding] = useState(false);
  const submitting = useRef(false);
  const [maybeReceipt, setReceipt] = useState(Option.none<{ readonly label: string; readonly commit: DependencyCommit }>());
  const maybeCommitted = Option.map(maybeReceipt, ({ commit }) => commit);
  const [maybeProblem, setProblem] = useState(Option.none<string>());
  const { abstracts, packages } = useConnectorIndex();
  const kinds = hasData(abstracts) ? connectorKinds(abstracts.data).map((key) => ({ key, label: key })) : [];
  const installed = Option.match(
    Arr.findFirst(groups, (group) => group.kind === kind),
    { onNone: () => [], onSome: ({ connectors }) => connectors },
  );
  // A system installed only for other kinds isn't offered here: the organization has its connector already.
  const installedSystems = new Set(groups.flatMap(({ connectors }) => connectors.map(({ system }) => system)));
  const published = Option.getOrElse(dataOf(packages), () => []).flatMap(({ name }) =>
    Option.match(getOfferedSystem(name), {
      onNone: () => [],
      onSome: (system) => (installedSystems.has(system) ? [] : [{ name, system }]),
    }),
  );
  const records = useConnectorRecords(published.map(({ name }) => name));
  const reads = published.map((item) => ({ ...item, maybeRecord: Option.fromUndefinedOr(records.get(item.name)) }));
  const loading = packages._tag === "Loading" || reads.some(({ maybeRecord }) => Option.isNone(maybeRecord));
  const unread = reads.flatMap(({ system, maybeRecord }) => (Option.exists(maybeRecord, ({ _tag }) => _tag === "Unread") ? [system] : []));
  const publishedOffers = reads.flatMap(({ name, system, maybeRecord }): ReadonlyArray<OfferedConnector> => {
    if (Option.isNone(maybeRecord) || maybeRecord.value._tag !== "Read") return [];
    const { version, kinds: provided } = maybeRecord.value;
    return provided.includes(kind) ? [{ id: name, packageName: name, label: system, maybeConnector: Option.none(), maybeVersion: Option.some(version) }] : [];
  });
  const offered = [...installedOffers(installed), ...publishedOffers].sort((a, b) => a.label.localeCompare(b.label));
  const maybeWanted = Option.orElse(maybeChosenId, () => Option.map(maybeCommitted, (commit) => commit.package));
  // An installed connector is chosen without waiting for npm, and what npm then adds to the list doesn't interrupt its sign-in.
  const maybeChosen = Option.firstSomeOf([
    Arr.findFirst(offered, ({ id, packageName }) => Option.contains(maybeWanted, id) || Option.contains(maybeWanted, packageName)),
    installed.length === 1 ? Arr.findFirst(offered, ({ maybeConnector }) => Option.isSome(maybeConnector)) : Option.none(),
    !loading && offered.length === 1 ? Arr.head(offered) : Option.none(),
  ]);
  const additions = useDependencyAdditions({
    organization,
    enabled: availability.available && Option.exists(maybeChosen, ({ maybeConnector }) => Option.isNone(maybeConnector)),
  });
  const maybeAddition = pipe(
    maybeChosen,
    Option.flatMap(({ packageName }) => Option.flatMap(dataOf(additions), (newest) => Option.fromUndefinedOr(newest.get(packageName)))),
  );
  // A commit can arrive before the subscription update. Keep its receipt until the corresponding row arrives, or another connector is chosen.
  const maybeAwaited = Option.filter(
    maybeCommitted,
    (committed) =>
      !Option.exists(maybeChosen, ({ packageName }) => packageName !== committed.package) &&
      !Option.exists(maybeAddition, (addition) => addition.commit === committed.commit),
  );
  const maybeCommit: Option.Option<DependencyCommit> = Option.orElse(maybeAwaited, () => maybeAddition);
  const deployed = Option.isNone(maybeAwaited) && Option.exists(maybeAddition, (addition) => addition.deployed);

  const add = async ({ packageName, label }: OfferedConnector) => {
    if (submitting.current || !availability.available) return;
    submitting.current = true;
    setAdding(true);
    setProblem(Option.none());
    try {
      const commit = await withoutRestart("save", () => addDependency({ organization, name: packageName }));
      setReceipt(Option.some({ label, commit }));
    } catch (cause) {
      setProblem(Option.some(formatFailure(cause, "Couldn’t install this connector.")));
    } finally {
      submitting.current = false;
      setAdding(false);
    }
  };

  const fields = (
    <>
      <RowName>Add connector</RowName>
      {abstracts._tag === "Failed" && (
        <ErrorText mt="0" text="left">
          {formatFailure(abstracts.error, "Couldn’t load connector kinds.")}
        </ErrorText>
      )}
      <ChoiceField
        name="Kind"
        value={kind}
        options={adding ? [] : kinds}
        maybeSelected={Option.some(kind)}
        onChoose={(next) => {
          setKind(next);
          setMethod(Option.none());
          setChosenId(Option.none());
          setProblem(Option.none());
        }}
      />
      <ChoiceField
        name="Connector"
        value={Option.match(maybeChosen, {
          onNone: () => {
            if (loading) return "Loading…";
            if (offered.length > 0) return "Choose a connector";
            return packages._tag === "Failed" || unread.length > 0 ? "Unavailable" : "None yet";
          },
          onSome: ({ label }) => label,
        })}
        options={adding ? [] : offered.map(({ id, label }) => ({ key: id, label }))}
        maybeSelected={Option.map(maybeChosen, ({ id }) => id)}
        onChoose={(next) => {
          setChosenId(Option.some(next));
          setMethod(Option.none());
          setProblem(Option.none());
        }}
      />
      {packages._tag === "Failed" && (
        <ErrorText mt="0" text="left">
          {formatFailure(packages.error, "Couldn’t load available connectors.")}
        </ErrorText>
      )}
      {!loading && unread.length > 0 && (
        <ErrorText mt="0" text="left">
          {getUnreadText({ unread, listed: published.length })}
        </ErrorText>
      )}
    </>
  );
  const cancel = (
    <SmallButton emphasis="secondary" disabled={adding} onPress={onCancel}>
      {cancelLabel}
    </SmallButton>
  );

  const maybeInstalled = Option.flatMap(maybeChosen, ({ maybeConnector }) => maybeConnector);
  if (Option.isSome(maybeInstalled)) {
    const connector = maybeInstalled.value;
    const options = connector.connectOptions;
    const maybeSelected = Option.orElse(
      Arr.findFirst(options, ({ id }) => Option.contains(maybeMethod, id)),
      () => Arr.head(options),
    );
    const servesKind = connector.resourcePermissions.length === 0 || connector.resourcePermissions.some(({ provider }) => provider === kind);
    return (
      <YStack px="4" py="3" gap="3">
        {Option.match(
          Option.filter(maybeSelected, () => servesKind),
          {
            onSome: (declaration) => (
              <InstalledConnectorSignIn
                key={connector.mount}
                organization={organization}
                connector={connector}
                declaration={declaration}
                needs={needs}
                fields={
                  <>
                    {fields}
                    {options.length > 1 && <ConnectionTypeChoice options={options} selected={declaration} onChoose={(id) => setMethod(Option.some(id))} />}
                  </>
                }
                cancelLabel={cancelLabel}
                onCancel={onCancel}
                onConnected={(connectionId) => onConnected(kind, connectionId)}
              />
            ),
            onNone: () => (
              <>
                {fields}
                <Dim>Sign-in unavailable</Dim>
                <Actions>{cancel}</Actions>
              </>
            ),
          },
        )}
      </YStack>
    );
  }

  if (Option.isSome(maybeCommit)) {
    const commit = maybeCommit.value;
    const label = Option.match(maybeChosen, {
      onNone: () => Option.match(maybeReceipt, { onNone: () => "", onSome: (receipt) => receipt.label }),
      onSome: (chosen) => chosen.label,
    });
    return (
      <YStack px="4" py="3" gap="3">
        <RowName>{label}</RowName>
        <YStack gap="1">
          <Dim>Status</Dim>
          <Value>{deployed ? "◌ Starting" : "◌ Deploying"}</Value>
        </YStack>
        <YStack gap="1">
          <Dim>Version</Dim>
          <Value>{commit.version}</Value>
        </YStack>
        <CommitLink commit={commit} />
        <Actions>{cancel}</Actions>
      </YStack>
    );
  }

  return (
    <YStack px="4" py="3" gap="3">
      {fields}
      {drawSome(
        Option.flatMap(maybeChosen, ({ maybeVersion }) => maybeVersion),
        (version) => (
          <YStack gap="1">
            <Dim>Version</Dim>
            <Value>{version}</Value>
          </YStack>
        ),
      )}
      <Actions>
        {drawSome(maybeChosen, (chosen) => {
          const install = (disabled: boolean) => (
            <SmallButton
              emphasis="primary"
              {...(disabled ? { disabled } : {})}
              onPress={() => {
                add(chosen).catch(ignore);
              }}
            >
              + Install connector
            </SmallButton>
          );
          if (!availability.available) return install(true);
          if (adding || additions._tag === "Loading") return <Spinner color="color" />;
          return hasData(additions) ? install(false) : <></>;
        })}
        {cancel}
      </Actions>
      {Option.isSome(maybeChosen) && !availability.available && <Dim>{availability.reason}</Dim>}
      {Option.isSome(maybeChosen) && additions._tag === "Failed" && (
        <ErrorText mt="0" text="left">
          {formatFailure(additions.error, "Couldn’t check connector installation status.")}
        </ErrorText>
      )}
      <RowProblem maybeProblem={maybeProblem} />
    </YStack>
  );
}

/** A commit's page on GitHub: repository IDs use owner/name, and a commit is a hexadecimal object ID. None for anything else. */
const getCommitUrl = ({ repository, commit }: DependencyCommit): Option.Option<string> =>
  /^[\w-]+\/(?!\.{1,2}$)[\w.-]+$/.test(repository) && /^[0-9a-f]{40}$/i.test(commit)
    ? Option.some(`https://github.com/${repository}/commit/${commit}`)
    : Option.none();

export function CommitLink({ commit }: { readonly commit: DependencyCommit }) {
  const [maybeProblem, setProblem] = useState(Option.none<string>());
  const short = commit.commit.slice(0, 7);
  return (
    <YStack gap="1">
      <Dim>Commit</Dim>
      <XStack gap="1" flexWrap="wrap">
        {Option.match(getCommitUrl(commit), {
          onNone: () => <Value>{short}</Value>,
          onSome: (href) => (
            <Value
              role="link"
              tabIndex={0}
              cursor="pointer"
              textDecorationLine="underline"
              onPress={() => {
                Linking.openURL(href).then(
                  () => setProblem(Option.none()),
                  () =>
                    setProblem(
                      Option.some(
                        userError(
                          "Couldn’t open this commit.",
                          "Your device couldn’t open the link in a browser.",
                          "Try again or open the repository directly on GitHub.",
                        ),
                      ),
                    ),
                );
              }}
            >
              {short}
            </Value>
          ),
        })}
        <Value>{`· ${commit.repository}`}</Value>
      </XStack>
      <RowProblem maybeProblem={maybeProblem} />
    </YStack>
  );
}
