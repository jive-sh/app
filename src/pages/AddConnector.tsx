import { Array as Arr, Option, pipe, Schema } from "effect";
import { dataOf, hasData } from "../liveQueries";
import { useEffect, useRef, useState } from "react";
import { Linking } from "react-native";
import { withoutRestart } from "../appUpdate";
import { connectorKinds } from "../connectorKinds";
import { useConnectorIndex, type Connector } from "../organizationConnectorsData";
import { addDependency, useDependencyAdditions, type DependencyCommit, type InstallAvailability } from "../organizationDependenciesData";
import { formatFailure, userError } from "../problem";
import type { Organization } from "../session";
import { Actions, ErrorText, SmallButton, Value } from "../theme/components";
import { drawSome, RowProblem } from "../theme/drawSome";
import { Dim, RowName } from "../theme/rows";
import { Spinner, XStack, YStack } from "../theme/tamagui";
import { ConnectionTypeChoice, ConnectorSignIn } from "./ConnectorConnection";
import { ChoiceField } from "./ConnectorField";

const connectorPrefix = (kind: string) => `jive-connector-${kind}-`;

/** An indexed connector goes straight to sign-in if installed, or through a commit and deployment first. */
export function AddConnector({
  organization,
  groups,
  initialKind,
  cancelLabel,
  onConnected,
  onCancel,
  availability,
}: {
  readonly organization: Pick<Organization, "name" | "convexServer">;
  readonly groups: ReadonlyArray<{ readonly kind: string; readonly connectors: ReadonlyArray<Connector> }>;
  readonly initialKind: string;
  readonly onConnected: (kind: string, connectionId: string) => void;
  readonly cancelLabel: string;
  readonly onCancel: () => void;
  readonly availability: InstallAvailability;
}) {
  const [kind, setKind] = useState(initialKind);
  const [maybeChosenPackage, setChosenPackage] = useState(Option.none<string>());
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
  const prefix = connectorPrefix(kind);
  const offered = Option.getOrElse(dataOf(packages), () => [])
    .flatMap(({ name }) => {
      if (!name.startsWith(prefix) || name.length === prefix.length) return [];
      const label = name.slice(prefix.length);
      return [{ name, label, maybeConnector: Arr.findFirst(installed, ({ system }) => system === label) }];
    })
    .sort((a, b) => a.label.localeCompare(b.label));
  const maybeName = Option.orElse(
    Option.map(maybeCommitted, (commit) => commit.package),
    () => maybeChosenPackage,
  );
  const maybeChosen = Option.orElse(
    Arr.findFirst(offered, ({ name }) => Option.contains(maybeName, name)),
    () => (offered.length === 1 ? Arr.head(offered) : Option.none()),
  );
  const additions = useDependencyAdditions({
    organization,
    enabled: availability.available && Option.exists(maybeChosen, ({ maybeConnector }) => Option.isNone(maybeConnector)),
  });
  const maybeAddition = pipe(
    maybeChosen,
    Option.flatMap(({ name }) => Option.flatMap(dataOf(additions), (newest) => Option.fromUndefinedOr(newest.get(name)))),
  );
  // A commit can arrive before the subscription update. Keep its receipt until the corresponding row arrives.
  const maybeAwaited = Option.filter(maybeCommitted, ({ commit }) => !Option.exists(maybeAddition, (addition) => addition.commit === commit));
  const maybeCommit: Option.Option<DependencyCommit> = Option.orElse(maybeAwaited, () => maybeAddition);
  const deployed = Option.isNone(maybeAwaited) && Option.exists(maybeAddition, (addition) => addition.deployed);

  const add = async ({ name, label }: { readonly name: string; readonly label: string }) => {
    if (submitting.current || !availability.available) return;
    submitting.current = true;
    setAdding(true);
    setProblem(Option.none());
    try {
      const commit = await withoutRestart("save", () => addDependency({ organization, name }));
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
          setChosenPackage(Option.none());
          setProblem(Option.none());
        }}
      />
      <ChoiceField
        name="Connector"
        value={Option.match(maybeChosen, {
          onNone: () => (packages._tag === "Loading" ? "Loading…" : offered.length === 0 ? "None yet" : "Choose a connector"),
          onSome: ({ label }) => label,
        })}
        options={adding ? [] : offered.map(({ name, label }) => ({ key: name, label }))}
        maybeSelected={Option.map(maybeChosen, ({ name }) => name)}
        onChoose={(next) => {
          setChosenPackage(Option.some(next));
          setMethod(Option.none());
          setProblem(Option.none());
        }}
      />
      {packages._tag === "Failed" && (
        <ErrorText mt="0" text="left">
          {formatFailure(packages.error, "Couldn’t load available connectors.")}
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
    // A connector mounted without resource selection lists no resource permissions, and its sign-in asks for none.
    const options = connector.connectOptions;
    const maybeSelected = Option.orElse(
      Arr.findFirst(options, ({ id }) => Option.contains(maybeMethod, id)),
      () => Arr.head(options),
    );
    const selectsResources = connector.resourcePermissions.length > 0;
    const requested = connector.resourcePermissions.filter(({ provider }) => provider === kind);
    return (
      <YStack px="4" py="3" gap="3">
        {Option.match(
          Option.filter(maybeSelected, () => !selectsResources || requested.length > 0),
          {
            onSome: (declaration) => (
              <ConnectorSignIn
                key={JSON.stringify([connector.mount, declaration.id])}
                maybeMethod={declaration.maybeMethod}
                organization={organization}
                mount={connector.mount}
                name={connector.system}
                declaration={declaration}
                requested={requested}
                maybeInitialInputs={Option.none()}
                startAtOnce={false}
                fields={
                  <>
                    {fields}
                    {options.length > 1 && <ConnectionTypeChoice options={options} selected={declaration} onChoose={(id) => setMethod(Option.some(id))} />}
                  </>
                }
                cancelLabel={cancelLabel}
                onProgress={() => {}}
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
    const label = Option.match(maybeReceipt, {
      onNone: () => Option.match(maybeChosen, { onNone: () => "", onSome: (chosen) => chosen.label }),
      onSome: (receipt) => receipt.label,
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
      {drawSome(maybeChosen, ({ name }) => (
        <ConnectorVersion key={name} name={name} />
      ))}
      <Actions>
        {drawSome(maybeChosen, (chosen) => {
          const install = (disabled: boolean) => (
            <SmallButton
              emphasis="primary"
              {...(disabled ? { disabled } : {})}
              onPress={() => {
                add(chosen);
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

const RegistryEntry = Schema.Struct({ version: Schema.String });
/** None when the registry doesn't say. The server can still resolve the version when the owner adds the package. */
async function getLatestVersion(name: string, signal: AbortSignal): Promise<Option.Option<string>> {
  try {
    const response = await fetch(`https://registry.npmjs.org/${encodeURIComponent(name)}/latest`, { signal });
    if (!response.ok) return Option.none();
    return Option.map(Schema.decodeUnknownOption(RegistryEntry)(await response.json()), ({ version }) => version);
  } catch {
    return Option.none();
  }
}

/** The registry preview is informational. The organization's server resolves and pins the version at commit time. */
function ConnectorVersion({ name }: { readonly name: string }) {
  const [version, setVersion] = useState("Loading…");
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15_000);
    let active = true;
    getLatestVersion(name, controller.signal).then((maybeVersion) => {
      clearTimeout(timer);
      if (active) setVersion(Option.getOrElse(maybeVersion, () => "Unavailable"));
    });
    return () => {
      active = false;
      clearTimeout(timer);
      controller.abort();
    };
  }, [name]);
  return (
    <YStack gap="1">
      <Dim>Version</Dim>
      <Value>{version}</Value>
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
