import { Array as Arr, Option, Result } from "effect";
import { useMemo, useRef, useState } from "react";
import { useHoldRestart } from "../appUpdate";
import { getShownBilling } from "../billingTexts";
import { defaultCheckedResourceKeys, getRequestedResources, getRequiredResourcesText, type ConnectorResourcePermission } from "../connectorResources";
import { ignore } from "../ignore";
import { hasData } from "../liveQueries";
import {
  addRepositories,
  filterWritableRepositories,
  getSelectableResources,
  isMissingPendingGitHostFunction,
  listPendingGitHostRepositories,
  maybeFirstOption,
  pendingGitHostSignIn,
  repositoryInputOf,
  suggestOrganizationName,
  unattachedPendingConnections,
  usePendingGitHostConnections,
  usePendingGitHostOptions,
  usePendingGitHostRequestWarning,
  type GitHostConnectorOption,
  type ListPendingRepositoriesReply,
  type PendingRepository,
} from "../pendingGitHostData";
import { formatFailure, formatProblem, userError } from "../problem";
import { createOrganization } from "../session";
import { Actions, ErrorText, NotTrustedLabel, PageButton, SmallButton, Text, TextField } from "../theme/components";
import { drawSome, RowProblem } from "../theme/drawSome";
import { Dim, Field, Row, RowAction, RowName, RowTop, Segmented, Tag } from "../theme/rows";
import { WEIGHT_STRONG } from "../theme/shape";
import { Spinner, XStack, YStack } from "../theme/tamagui";
import { BillingField, useMyBilling } from "./BillingDetails";
import { ConnectorSignInWithDriver } from "./ConnectorConnection";
import { ChoiceField } from "./ConnectorField";
import { ConnectorPermissions } from "./ConnectorPermissions";

type Hosting = "managed" | "selfHosted";

const HOSTINGS: ReadonlyArray<{ readonly option: Hosting; readonly label: string }> = [
  { option: "managed", label: "Managed" },
  { option: "selfHosted", label: "Self-hosted" },
];

interface LoadingReposStep {
  readonly status: "loadingRepos";
  readonly pendingConnectionId: string;
  readonly maybeAccountName: Option.Option<string>;
  readonly maybeProblem: Option.Option<string>;
}
/** The repositories loaded so far, and where the next page starts: none once every page is loaded. */
interface LoadedRepositories {
  readonly pendingConnectionId: string;
  readonly accountName: string;
  readonly repositories: ReadonlyArray<PendingRepository>;
  readonly maybeNextCursor: Option.Option<string>;
}
interface ChooseRepoStep extends LoadedRepositories {
  readonly status: "chooseRepo";
  readonly loadingMore: boolean;
  /** Why the next page didn't load. */
  readonly maybeProblem: Option.Option<string>;
}
interface DetailsStep extends LoadedRepositories {
  readonly status: "details";
  readonly repository: PendingRepository;
}
type RepoFlowStep = { readonly status: "gitHost"; readonly signingIn: boolean } | LoadingReposStep | ChooseRepoStep | DetailsStep;

type RepositoriesPage = Extract<ListPendingRepositoriesReply, { status: "ok" }>;

/** A page of repositories, or the problem to show in its place. */
const loadPage = async ({
  whatFailed,
  ...page
}: Parameters<typeof listPendingGitHostRepositories>[0] & { readonly whatFailed: string }): Promise<Result.Result<RepositoriesPage, string>> => {
  try {
    const reply = await listPendingGitHostRepositories(page);
    if (reply.status === "ok") return Result.succeed(reply);
    const why = reply.reason.trim() === "" ? "Jive’s server couldn’t list repositories for that account." : reply.reason;
    return Result.fail(userError(whatFailed, why, "Retry or connect a different account."));
  } catch (cause) {
    return Result.fail(formatFailure(cause, whatFailed));
  }
};

/**
 * "+ New": creates an organization backed by a git repository.
 * 1. Connects a `git-host` account: reuses an existing unattached pending connection, or lists the permissions and runs the shared connector sign-in flow.
 * 2. Lists writable repositories (`canPush: true`), a page at a time, so the person selects their target repository.
 * 3. Configures Organization name (auto-suggested from `<owner>-<repo>`) and `Convex Hosting` (`Managed` / `Self-hosted`), then creates the organization.
 *
 * When connected to a pre-`0.74.0` `@jive-sh/server` deployment without `pendingGitHostConnections:*`, falls back cleanly to the direct Name + `Convex Hosting` form.
 */
export function NewOrganizationForm({ onCreated }: { readonly onCreated: (name: string) => Promise<void> }) {
  const [attempt, retry] = useState(0);
  const optionsRead = usePendingGitHostOptions();
  const useLegacyFallback = optionsRead._tag === "Failed" && isMissingPendingGitHostFunction(optionsRead.error);
  const connectionsRead = usePendingGitHostConnections(!useLegacyFallback);

  if (useLegacyFallback) {
    return <LegacyNewOrganizationForm onCreated={onCreated} />;
  }

  if (optionsRead._tag === "Failed") {
    return (
      <YStack role="group" aria-label="New organization">
        <Row>
          <ErrorText mt="0" text="left">
            {formatFailure(optionsRead.error, "Couldn’t load git host connectors.")}
          </ErrorText>
          <Actions>
            <SmallButton emphasis="secondary" onPress={() => retry((count) => count + 1)}>
              Retry
            </SmallButton>
          </Actions>
        </Row>
      </YStack>
    );
  }

  if (connectionsRead._tag === "Failed" && !isMissingPendingGitHostFunction(connectionsRead.error)) {
    return (
      <YStack role="group" aria-label="New organization">
        <Row>
          <ErrorText mt="0" text="left">
            {formatFailure(connectionsRead.error, "Couldn’t load pending git host connections.")}
          </ErrorText>
          <Actions>
            <SmallButton emphasis="secondary" onPress={() => retry((count) => count + 1)}>
              Retry
            </SmallButton>
          </Actions>
        </Row>
      </YStack>
    );
  }

  if (!hasData(optionsRead) || !hasData(connectionsRead)) {
    return (
      <YStack role="group" aria-label="New organization">
        <Row items="center" borderBottomWidth={0}>
          <Spinner color="color" />
        </Row>
      </YStack>
    );
  }

  return <RepoBackedNewOrganizationForm key={attempt} options={optionsRead.data} pendingConnections={connectionsRead.data} onCreated={onCreated} />;
}

function RepoBackedNewOrganizationForm({
  options,
  pendingConnections,
  onCreated,
}: {
  readonly options: ReadonlyArray<GitHostConnectorOption>;
  readonly pendingConnections: ReadonlyArray<import("../pendingGitHostData").PendingGitHostConnection>;
  readonly onCreated: (name: string) => Promise<void>;
}) {
  const [step, setStep] = useState<RepoFlowStep>({ status: "gitHost", signingIn: false });
  const [maybeChosenSystem, setChosenSystem] = useState(Option.none<string>());
  const [maybeChosenConnectionId, setChosenConnectionId] = useState(Option.none<string>());
  const [repoFilter, setRepoFilter] = useState("");
  const [name, setName] = useState("");
  const [nameEdited, setNameEdited] = useState(false);
  const [hosting, setHosting] = useState<Hosting>("managed");
  const [url, setUrl] = useState("");
  const [adminKey, setAdminKey] = useState("");
  const [creating, setCreating] = useState(false);
  const [maybeProblem, setProblem] = useState(Option.none<string>());
  /** The step whose next page was last asked for. */
  const askedMoreFrom = useRef<RepoFlowStep>(step);

  useHoldRestart("form", creating || step.status !== "gitHost" || step.signingIn || [name, url, adminKey].some((text) => text !== ""));

  const maybeBilling = Option.filter(getShownBilling(useMyBilling()), () => hosting === "managed");
  const waitsForCard = Option.exists(maybeBilling, ({ managed }) => managed.status !== "allowed");

  const maybeOption = Option.orElse(
    Arr.findFirst(options, ({ system }) => Option.contains(maybeChosenSystem, system)),
    () => maybeFirstOption(options),
  );
  const unattached = Option.match(maybeOption, {
    onNone: () => [],
    onSome: (option) => unattachedPendingConnections(pendingConnections, option.system),
  });
  const maybeSelectedConnection = Option.orElse(
    Arr.findFirst(unattached, ({ id }) => Option.contains(maybeChosenConnectionId, id)),
    () => (unattached.length === 1 ? Arr.head(unattached) : Option.none()),
  );

  /** Goes from one step to the next, unless the person has gone elsewhere meanwhile. */
  const moveOn = (from: RepoFlowStep, to: RepoFlowStep) => setStep((current) => (current === from ? to : current));

  const loadRepositories = async (pendingConnectionId: string, maybeAccountName: Option.Option<string>) => {
    const loading: LoadingReposStep = { status: "loadingRepos", pendingConnectionId, maybeAccountName, maybeProblem: Option.none() };
    setProblem(Option.none());
    setRepoFilter("");
    setStep(loading);
    const page = await loadPage({ pendingConnectionId, maybeCursor: Option.none(), whatFailed: "Couldn’t load repositories." });
    if (Result.isFailure(page)) {
      moveOn(loading, { ...loading, maybeProblem: Option.some(page.failure) });
      return;
    }
    moveOn(loading, {
      status: "chooseRepo",
      pendingConnectionId,
      accountName: page.success.account.name,
      repositories: page.success.repositories,
      maybeNextCursor: page.success.maybeNextCursor,
      loadingMore: false,
      maybeProblem: Option.none(),
    });
  };

  const loadMoreRepositories = async (state: ChooseRepoStep) => {
    // A second tap can come before the button is gone.
    if (askedMoreFrom.current === state) return;
    askedMoreFrom.current = state;
    const loading: ChooseRepoStep = { ...state, loadingMore: true, maybeProblem: Option.none() };
    setProblem(Option.none());
    moveOn(state, loading);
    const { pendingConnectionId, maybeNextCursor } = state;
    const page = await loadPage({ pendingConnectionId, maybeCursor: maybeNextCursor, whatFailed: "Couldn’t load more repositories." });
    if (Result.isFailure(page)) {
      moveOn(loading, { ...loading, loadingMore: false, maybeProblem: Option.some(page.failure) });
      return;
    }
    moveOn(loading, {
      ...loading,
      repositories: addRepositories(loading.repositories, page.success.repositories),
      maybeNextCursor: page.success.maybeNextCursor,
      loadingMore: false,
    });
  };

  const chooseRepository = (state: ChooseRepoStep, repository: PendingRepository) => {
    setProblem(Option.none());
    if (!nameEdited) {
      setName(suggestOrganizationName(repository.owner, repository.name));
    }
    setStep({
      status: "details",
      pendingConnectionId: state.pendingConnectionId,
      accountName: state.accountName,
      repositories: state.repositories,
      maybeNextCursor: state.maybeNextCursor,
      repository,
    });
  };

  const submit = async (state: DetailsStep) => {
    setCreating(true);
    setProblem(Option.none());
    try {
      const trimmedName = name.trim();
      const created = await createOrganization({
        name: trimmedName,
        convexServer: hosting === "managed" ? { hosting } : { hosting, url: url.trim(), adminKey: adminKey.trim() },
        maybeRepository: Option.some(repositoryInputOf(state.repository)),
        maybePendingConnectionId: Option.some(state.pendingConnectionId),
      });
      setAdminKey("");
      await onCreated(created.name);
    } catch (cause) {
      setProblem(formatProblem(cause, "Couldn’t create this organization."));
    } finally {
      setCreating(false);
    }
  };

  if (step.status === "gitHost") {
    if (options.length === 0) {
      return (
        <YStack role="group" aria-label="New organization">
          <Row>
            <Dim>No git host connectors are available to create an organization right now.</Dim>
          </Row>
        </YStack>
      );
    }
    if (step.signingIn && Option.isSome(maybeOption)) {
      return (
        <YStack role="group" aria-label="New organization" px="4" py="3" gap="3">
          <GitHostSignIn
            option={maybeOption.value}
            onCancel={() => {
              setProblem(Option.none());
              setStep({ status: "gitHost", signingIn: false });
            }}
            onConnected={(connectionId) => {
              loadRepositories(connectionId, Option.none()).catch(ignore);
            }}
          />
          <RowProblem maybeProblem={maybeProblem} />
        </YStack>
      );
    }

    return (
      <YStack role="group" aria-label="New organization" px="4" py="3" gap="3">
        <YStack gap="1">
          <RowName>1. Connect a repository host</RowName>
          <Dim fontSize={14}>Choose a git host account to pick the repository for this organization’s starter package.</Dim>
        </YStack>
        {options.length > 1 && (
          <ChoiceField
            name="Git host"
            value={Option.match(maybeOption, { onNone: () => "Choose a git host", onSome: ({ name: label }) => label })}
            maybeSelected={Option.map(maybeOption, ({ system }) => system)}
            options={options.map(({ system, name: label }) => ({ key: system, label }))}
            onChoose={(system) => {
              setChosenSystem(Option.some(system));
              setChosenConnectionId(Option.none());
              setProblem(Option.none());
            }}
          />
        )}
        {unattached.length > 1 && (
          <ChoiceField
            name="Connected account"
            value={Option.match(maybeSelectedConnection, { onNone: () => "Choose an account", onSome: ({ account }) => account.name })}
            maybeSelected={Option.map(maybeSelectedConnection, ({ id }) => id)}
            options={unattached.map(({ id, account }) => ({ key: id, label: account.name }))}
            onChoose={(id) => {
              setChosenConnectionId(Option.some(id));
              setProblem(Option.none());
            }}
          />
        )}
        {unattached.length === 1 && Option.isSome(maybeSelectedConnection) && (
          <YStack gap="0-5">
            <Dim fontSize={13}>Connected account</Dim>
            <Text fontSize={15} fontWeight={WEIGHT_STRONG}>
              {maybeSelectedConnection.value.account.name}
            </Text>
          </YStack>
        )}
        <YStack gap="2">
          {Option.isSome(maybeSelectedConnection) ? (
            <>
              <PageButton
                emphasis="primary"
                onPress={() => {
                  const chosen = maybeSelectedConnection.value;
                  loadRepositories(chosen.id, Option.some(chosen.account.name)).catch(ignore);
                }}
              >
                {`Continue with ${maybeSelectedConnection.value.account.name}`}
              </PageButton>
              {Option.isSome(maybeOption) && (
                <PageButton
                  emphasis="secondary"
                  onPress={() => {
                    setProblem(Option.none());
                    setStep({ status: "gitHost", signingIn: true });
                  }}
                >
                  {`Connect a different ${maybeOption.value.name} account`}
                </PageButton>
              )}
            </>
          ) : (
            <PageButton
              emphasis="primary"
              disabled={Option.isNone(maybeOption)}
              onPress={() => {
                setProblem(Option.none());
                setStep({ status: "gitHost", signingIn: true });
              }}
            >
              {Option.match(maybeOption, { onNone: () => "Connect", onSome: ({ name: label }) => `Connect ${label}` })}
            </PageButton>
          )}
        </YStack>
        <RowProblem maybeProblem={maybeProblem} />
      </YStack>
    );
  }

  if (step.status === "loadingRepos") {
    return (
      <YStack role="group" aria-label="New organization" px="4" py="3" gap="3">
        <RowName>2. Select a repository</RowName>
        {Option.isNone(step.maybeProblem) ? (
          <LoadingLine>
            {Option.match(step.maybeAccountName, {
              onNone: () => "Loading writable repositories…",
              onSome: (accountName) => `Loading writable repositories for ${accountName}…`,
            })}
          </LoadingLine>
        ) : (
          <>
            <RowProblem maybeProblem={step.maybeProblem} />
            <Actions>
              <SmallButton
                emphasis="primary"
                onPress={() => {
                  loadRepositories(step.pendingConnectionId, step.maybeAccountName).catch(ignore);
                }}
              >
                Retry
              </SmallButton>
              <SmallButton
                emphasis="secondary"
                onPress={() => {
                  setProblem(Option.none());
                  setStep({ status: "gitHost", signingIn: false });
                }}
              >
                Back
              </SmallButton>
            </Actions>
          </>
        )}
      </YStack>
    );
  }

  if (step.status === "chooseRepo") {
    const allWritable = step.repositories.filter((repo) => repo.canPush);
    const matching = filterWritableRepositories(step.repositories, repoFilter);
    const hasMore = Option.isSome(step.maybeNextCursor);
    return (
      <YStack role="group" aria-label="New organization">
        <Row>
          <RowName>2. Select a repository</RowName>
          <Dim fontSize={14}>{`Connected as ${step.accountName}. Choose an empty or starter repository you can push to.`}</Dim>
          <RowAction
            onPress={() => {
              setProblem(Option.none());
              setStep({ status: "gitHost", signingIn: false });
            }}
          >
            Change account
          </RowAction>
        </Row>
        {allWritable.length === 0 && hasMore ? (
          <Row>
            <Dim fontSize={14}>You can’t push to any of the repositories loaded so far. Load more to keep looking.</Dim>
          </Row>
        ) : allWritable.length === 0 ? (
          <Row gap="3">
            <Dim fontSize={14}>No writable repositories were found for this account. Create an empty repository on GitHub, then refresh.</Dim>
            <Actions>
              <SmallButton
                emphasis="primary"
                onPress={() => {
                  loadRepositories(step.pendingConnectionId, Option.some(step.accountName)).catch(ignore);
                }}
              >
                Refresh
              </SmallButton>
              <SmallButton
                emphasis="secondary"
                onPress={() => {
                  setProblem(Option.none());
                  setStep({ status: "gitHost", signingIn: false });
                }}
              >
                Back
              </SmallButton>
            </Actions>
          </Row>
        ) : (
          <>
            <Field name="Filter repositories">
              <TextField
                aria-label="Filter repositories"
                placeholder="owner/repository"
                value={repoFilter}
                onChangeText={setRepoFilter}
                autoCapitalize="none"
              />
            </Field>
            <YStack role="list" aria-label="Repositories" mt="3" borderTopWidth={1} borderColor="line-color">
              {matching.length === 0 ? (
                <Row>
                  <Dim fontSize={14}>
                    {hasMore
                      ? "None of the writable repositories loaded so far match that filter. Load more to keep looking."
                      : "No writable repositories match that filter."}
                  </Dim>
                </Row>
              ) : (
                matching.map((repo) => (
                  <XStack
                    key={repo.immutableId}
                    role="button"
                    tabIndex={0}
                    aria-label={`${repo.fullName}, ${repo.visibility}`}
                    onPress={() => chooseRepository(step, repo)}
                    cursor="pointer"
                    borderBottomWidth={1}
                    borderColor="line-color"
                    px="4"
                    py="3"
                    items="center"
                    justify="space-between"
                    gap="2"
                  >
                    <Text fontSize={15} flex={1} minW={0} numberOfLines={1}>
                      {repo.fullName}
                    </Text>
                    <Tag>{repo.visibility === "public" ? "Public" : "Private"}</Tag>
                  </XStack>
                ))
              )}
            </YStack>
          </>
        )}
        {hasMore && (
          <MoreRepositories
            loading={step.loadingMore}
            maybeProblem={step.maybeProblem}
            onLoad={() => {
              loadMoreRepositories(step).catch(ignore);
            }}
          />
        )}
        <RowProblem maybeProblem={maybeProblem} />
      </YStack>
    );
  }

  return (
    <YStack role="group" aria-label="New organization">
      <Row>
        <RowTop justify="space-between">
          <RowName>3. Organization details</RowName>
          <Tag>{step.repository.visibility === "public" ? "Public" : "Private"}</Tag>
        </RowTop>
        <Text fontSize={15}>{step.repository.fullName}</Text>
        <RowAction
          onPress={() => {
            setProblem(Option.none());
            setStep({
              status: "chooseRepo",
              pendingConnectionId: step.pendingConnectionId,
              accountName: step.accountName,
              repositories: step.repositories,
              maybeNextCursor: step.maybeNextCursor,
              loadingMore: false,
              maybeProblem: Option.none(),
            });
          }}
        >
          Change repository
        </RowAction>
      </Row>
      <Field name="Name">
        <TextField
          aria-label="Name"
          value={name}
          onChangeText={(value: string) => {
            setNameEdited(true);
            setName(value);
          }}
          autoCapitalize="none"
          maxLength={64}
        />
      </Field>
      <Field name="Convex Hosting">
        <Segmented name="Convex Hosting" options={HOSTINGS} chosen={hosting} onChoose={setHosting} />
      </Field>
      {hosting === "selfHosted" && (
        <>
          <Field name="Server address">
            <TextField aria-label="Server address" placeholder="https://" value={url} onChangeText={setUrl} autoCapitalize="none" />
          </Field>
          <Field name="Admin key">
            <TextField aria-label="Admin key" value={adminKey} onChangeText={setAdminKey} type="password" secureTextEntry autoCapitalize="none" />
          </Field>
        </>
      )}
      {drawSome(maybeBilling, (billing) => (
        <BillingField billing={billing} />
      ))}
      <YStack mx="4" my="4" items="stretch">
        {creating ? (
          <Spinner color="color" />
        ) : (
          <PageButton
            emphasis={waitsForCard ? "secondary" : "primary"}
            disabled={waitsForCard}
            onPress={() => {
              submit(step).catch(ignore);
            }}
          >
            Create
          </PageButton>
        )}
        {drawSome(maybeProblem, (problem) => (
          <ErrorText text="left">{problem}</ErrorText>
        ))}
      </YStack>
    </YStack>
  );
}

const LoadingLine = ({ children }: { readonly children: string }) => (
  <XStack items="center" gap="2">
    <Spinner color="color" />
    <Dim fontSize={14}>{children}</Dim>
  </XStack>
);

/** Ends a list that has another page: what loads it, that it is on its way, or why it didn't load. */
function MoreRepositories({
  loading,
  maybeProblem,
  onLoad,
}: {
  readonly loading: boolean;
  readonly maybeProblem: Option.Option<string>;
  readonly onLoad: () => void;
}) {
  return (
    <Row>
      {loading ? (
        <LoadingLine>Loading more repositories…</LoadingLine>
      ) : (
        <>
          <RowProblem maybeProblem={maybeProblem} />
          <Actions>
            <SmallButton emphasis="secondary" onPress={onLoad}>
              {Option.isSome(maybeProblem) ? "Retry" : "Load more repositories"}
            </SmallButton>
          </Actions>
        </>
      )}
    </Row>
  );
}

interface GitHostSignInProps {
  readonly option: GitHostConnectorOption;
  readonly onCancel: () => void;
  readonly onConnected: (connectionId: string) => void;
}

/** The sign-in to a Git host, after the list of its permissions where Jive's server takes a choice of them. */
function GitHostSignIn(props: GitHostSignInProps) {
  // Read once, so a server updated meanwhile doesn't end a sign-in that waits for approval.
  const [maybeResourcePermissions] = useState(() => getSelectableResources(props.option));
  return Option.match(maybeResourcePermissions, {
    onNone: () => <FixedGitHostSignIn {...props} />,
    onSome: (resourcePermissions) => <ChosenGitHostSignIn {...props} resourcePermissions={resourcePermissions} />,
  });
}

/** Asks for the checked resource types. Those that creating an organization needs start checked, and it can't start without them. */
function ChosenGitHostSignIn({
  resourcePermissions,
  ...props
}: GitHostSignInProps & { readonly resourcePermissions: ReadonlyArray<ConnectorResourcePermission> }) {
  const { system, name, connect } = props.option;
  const driver = useMemo(() => pendingGitHostSignIn({ system, sendsRequested: true }), [system]);
  const [checked, setChecked] = useState<ReadonlySet<string>>(() => defaultCheckedResourceKeys(resourcePermissions));
  const maybeRequired = getRequiredResourcesText({ resourcePermissions, checked });
  // The server has no warning for a choice that it refuses.
  const maybeRequested = Option.filter(getRequestedResources({ resourcePermissions, checked }), () => Option.isNone(maybeRequired));
  const warning = usePendingGitHostRequestWarning({ system, maybeRequested });
  // A server without this query takes no choice, so none is offered.
  if (warning._tag === "Failed" && isMissingPendingGitHostFunction(warning.error)) return <FixedGitHostSignIn {...props} />;
  return (
    <ConnectorSignInWithDriver
      driver={driver}
      name={name}
      declaration={connect}
      requested={Option.getOrElse(maybeRequested, () => [])}
      ready={Option.isSome(maybeRequested) && hasData(warning)}
      maybeInitialInputs={Option.none()}
      fields={
        <>
          <RowName>1. Connect a repository host</RowName>
          <Dim>Permissions</Dim>
          <ConnectorPermissions
            resourcePermissions={resourcePermissions}
            checked={checked}
            enabledKeys={new Set()}
            disabled={false}
            onChange={setChecked}
            maybeGrant={Option.map(maybeRequested, () => ({ title: `${name} will grant`, warning, maybeDropped: Option.none() }))}
          />
          {drawSome(maybeRequired, (text) => (
            <NotTrustedLabel fontSize={13}>{`⚠ ${text}`}</NotTrustedLabel>
          ))}
        </>
      }
      cancelLabel="Back"
      startAtOnce={false}
      onProgress={() => {}}
      onCancel={props.onCancel}
      onConnected={props.onConnected}
    />
  );
}

/** Asks for what an older server always asks its Git host for, which it doesn't list. */
function FixedGitHostSignIn({ option, onCancel, onConnected }: GitHostSignInProps) {
  const { system, name, connect } = option;
  const driver = useMemo(() => pendingGitHostSignIn({ system, sendsRequested: false }), [system]);
  return (
    <ConnectorSignInWithDriver
      driver={driver}
      name={name}
      declaration={connect}
      requested={[]}
      ready
      maybeInitialInputs={Option.none()}
      fields={<></>}
      cancelLabel="Back"
      startAtOnce={connect.inputs.length === 0 && Option.isNone(connect.maybeInstructions)}
      onProgress={() => {}}
      onCancel={onCancel}
      onConnected={onConnected}
    />
  );
}

/** Fallback form when connected to an older `@jive-sh/server` deployment before `pendingGitHostConnections:*` (`0.74.0`). */
function LegacyNewOrganizationForm({ onCreated }: { readonly onCreated: (name: string) => Promise<void> }) {
  const [name, setName] = useState("");
  const [hosting, setHosting] = useState<Hosting>("managed");
  const [url, setUrl] = useState("");
  const [adminKey, setAdminKey] = useState("");
  const [creating, setCreating] = useState(false);
  const [maybeProblem, setProblem] = useState(Option.none<string>());
  useHoldRestart("form", creating || [name, url, adminKey].some((text) => text !== ""));
  const maybeBilling = Option.filter(getShownBilling(useMyBilling()), () => hosting === "managed");
  const waitsForCard = Option.exists(maybeBilling, ({ managed }) => managed.status !== "allowed");

  const create = async () => {
    setCreating(true);
    setProblem(Option.none());
    try {
      const trimmedName = name.trim();
      const organization = await createOrganization({
        name: trimmedName,
        convexServer: hosting === "managed" ? { hosting } : { hosting, url: url.trim(), adminKey: adminKey.trim() },
        maybeRepository: Option.none(),
        maybePendingConnectionId: Option.none(),
      });
      setAdminKey("");
      await onCreated(organization.name);
    } catch (cause) {
      setProblem(formatProblem(cause, "Couldn’t create this organization."));
    } finally {
      setCreating(false);
    }
  };

  return (
    <YStack role="group" aria-label="New organization">
      <Field name="Name">
        <TextField aria-label="Name" value={name} onChangeText={setName} autoCapitalize="none" maxLength={80} />
      </Field>
      <Field name="Convex Hosting">
        <Segmented name="Convex Hosting" options={HOSTINGS} chosen={hosting} onChoose={setHosting} />
      </Field>
      {hosting === "selfHosted" && (
        <>
          <Field name="Server address">
            <TextField aria-label="Server address" placeholder="https://" value={url} onChangeText={setUrl} autoCapitalize="none" />
          </Field>
          <Field name="Admin key">
            <TextField aria-label="Admin key" value={adminKey} onChangeText={setAdminKey} type="password" secureTextEntry autoCapitalize="none" />
          </Field>
        </>
      )}
      {drawSome(maybeBilling, (billing) => (
        <BillingField billing={billing} />
      ))}
      <YStack mx="4" my="4" items="stretch">
        {creating ? (
          <Spinner color="color" />
        ) : (
          <PageButton
            emphasis={waitsForCard ? "secondary" : "primary"}
            disabled={waitsForCard}
            onPress={() => {
              create().catch(ignore);
            }}
          >
            Create
          </PageButton>
        )}
        {drawSome(maybeProblem, (problem) => (
          <ErrorText text="left">{problem}</ErrorText>
        ))}
      </YStack>
    </YStack>
  );
}
