import { api } from "@jive-sh/server-client";
import { Option, pipe, Result, Schema } from "effect";
import { useMemo } from "react";
import { organizationCalls } from "./convex";
import { makeFunctionReference, type OrNothing } from "./convex/functions";
import { type AccountStatus, decodeAccountStatus } from "./connectorAccountStatus";
import { decodeFlatSteps, type FlatSetupStepDescriptor } from "./connectorFlatSetup";
import { mergePackageIndexReads } from "./connectorKinds";
import {
  completePasskeySetupOnClient,
  completeSetupStepRef,
  decodeAccountSetup,
  type AccountSetupStep,
  type CompleteSetupStepResult,
  type PasskeyVerifyReply,
  type SetupCompletion,
} from "./connectorPasskeySetup";
import type { ConnectorResourcePermission, RequestedResource } from "./connectorResources";
import { ConnectOptionSchema, signInOptions, type SignInOption, type ConnectorConnectDeclaration, type WaitingForConnector } from "./connectorSignIn";
import { pollSetupStepRef, readSshKeyAutomationReply, startSetupStepRef, type SshKeyAutomationReply } from "./connectorSshKeySetup";
import { type LiveRead, useDecodedRead, useLiveQuery, useOrganizationQuery } from "./liveQueries";
import { Problem, serverUnavailableProblem } from "./problem";
import type { Organization } from "./session";

/**
 * An organization's connectors, read from and signed in on the organization's own server, which installs them
 * (`connectors:groups`, `connectors:startSignIn`, `connectors:pollSignIn` there), with the organization session
 * the app derives locally (`convex/`). Jive's own server keeps no connector data.
 */

type OrganizationServer = Pick<Organization, "name" | "convexServer">;

const Requested = Schema.Struct({ provider: Schema.String, resourceType: Schema.String });
const Resource = Schema.Struct({ type: Schema.String, id: Schema.String, name: Schema.String, url: Schema.optionalKey(Schema.String) });
const RepositoryAccount = pipe(
  Schema.Struct({ id: Schema.String, name: Schema.String, maybeConnectionId: Schema.OptionFromNullOr(Schema.String) }),
  Schema.encodeKeys({ maybeConnectionId: "connectionId" }),
);
const UsedByItem = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("workflow"), label: Schema.String, workflow: Schema.String }),
  Schema.Struct({ kind: Schema.Literal("repository"), label: Schema.String, repository: Schema.String, url: Schema.optionalKey(Schema.String) }),
]);
export type UsedByItem = typeof UsedByItem.Type;
const NeededBy = Schema.Struct({
  workflows: Schema.Array(Schema.String),
  repositories: Schema.Array(Schema.String),
});
const ResourcePermissionEntry = pipe(
  Schema.Struct({
    ...Requested.fields,
    label: Schema.String,
    description: Schema.String,
    permissions: Schema.Array(Schema.String),
    maybePermissionCapabilities: Schema.OptionFromOptionalKey(Schema.Record(Schema.String, Schema.Array(Schema.String))),
    maybeNeededFor: Schema.OptionFromOptionalKey(Schema.Array(Schema.String)),
    maybeNeededBy: Schema.OptionFromOptionalKey(NeededBy),
  }),
  Schema.encodeKeys({
    maybePermissionCapabilities: "permissionCapabilities",
    maybeNeededFor: "neededFor",
    maybeNeededBy: "neededBy",
  }),
);

/** An account as a server lists it. Its status and its setup are read apart, since a newer server may send kinds this app doesn't know. */
const ListedAccount = pipe(
  Schema.Struct({
    connectionId: Schema.String,
    maybeCanonicalId: Schema.OptionFromOptionalKey(Schema.String),
    maybeMethod: Schema.OptionFromOptionalKey(Schema.String),
    maybeAccountName: Schema.OptionFromNullOr(Schema.String),
    /** What it reaches. A server older than `enabled` lists the types it was signed in for among them. */
    maybeResources: Schema.OptionFromNullOr(Schema.Array(Schema.Union([Resource, Requested]))),
    maybeEnabled: Schema.OptionFromOptionalKey(Schema.Array(Requested)),
    maybeUsedByItems: Schema.OptionFromOptionalKey(Schema.Array(UsedByItem)),
    maybeUsedBy: Schema.OptionFromOptionalKey(Schema.Array(Schema.String)),
    maybeStatus: Schema.OptionFromOptionalKey(Schema.Unknown),
    maybeSetup: Schema.OptionFromOptionalKey(Schema.Unknown),
    maybePasskeySetup: Schema.OptionFromOptionalKey(Schema.Unknown),
    maybeFlatSteps: Schema.OptionFromOptionalKey(Schema.Array(Schema.Unknown)),
  }),
  Schema.encodeKeys({
    maybeCanonicalId: "canonicalId",
    maybeMethod: "method",
    maybeAccountName: "accountName",
    maybeResources: "resources",
    maybeEnabled: "enabled",
    maybeUsedBy: "usedBy",
    maybeUsedByItems: "usedByItems",
    maybeStatus: "status",
    maybeSetup: "setup",
    maybePasskeySetup: "passkeySetup",
    maybeFlatSteps: "flatSteps",
  }),
);
/** A connector as a server lists it. A way to connect or a host this app doesn't know costs only that connector's sign-in. */
const ListedConnector = pipe(
  Schema.Struct({
    mount: Schema.String,
    system: Schema.String,
    name: Schema.String,
    connectHosts: Schema.Array(Schema.String),
    connect: Schema.Unknown,
    maybeConnectOptions: Schema.OptionFromOptionalKey(Schema.Array(ConnectOptionSchema)),
    resourceTypes: Schema.Array(Schema.String),
    maybeResourcePermissions: Schema.OptionFromOptionalKey(Schema.Array(ResourcePermissionEntry)),
    /** Backwards-compat fallback for pre-`0.77.0` organization servers that still send `offers`. */
    maybeLegacyOffers: Schema.OptionFromOptionalKey(Schema.Array(ResourcePermissionEntry)),
    connections: Schema.Array(ListedAccount),
    maybeRepositories: Schema.OptionFromOptionalKey(Schema.Array(RepositoryAccount)),
  }),
  Schema.encodeKeys({
    maybeConnectOptions: "connectOptions",
    maybeResourcePermissions: "resourcePermissions",
    maybeLegacyOffers: "offers",
    maybeRepositories: "repositories",
  }),
);
const ListedGroups = pipe(
  Schema.Struct({
    canConnect: Schema.Boolean,
    maybeInstallBlocked: Schema.OptionFromOptionalKey(Schema.String),
    categories: Schema.Array(Schema.Struct({ kind: Schema.String, name: Schema.String, connectors: Schema.Array(ListedConnector) })),
  }),
  Schema.encodeKeys({ maybeInstallBlocked: "installBlocked" }),
);

/** The type with some of its fields typed as the server writes them. */
type Retyped<T, Fields> = { [Key in keyof T]: Key extends keyof Fields ? Fields[Key] : T[Key] };
/** What the server answers, written in the parts that the names of saved copies are made from. */
type AccountAnswer = Pick<typeof ListedAccount.Encoded, "connectionId" | "accountName"> & Omit<typeof ListedAccount.Encoded, "connectionId" | "accountName">;
type ConnectorAnswer = Retyped<
  Omit<typeof ListedConnector.Encoded, "resourcePermissions" | "offers" | "connections">,
  { connectHosts: ReadonlyArray<"app" | "extension">; connect: OrNothing<typeof ConnectorConnectDeclaration.Encoded> }
> &
  Pick<typeof ListedConnector.Encoded, "resourcePermissions"> &
  Retyped<Pick<typeof ListedConnector.Encoded, "connections">, { connections: ReadonlyArray<AccountAnswer> }>;
type GroupsAnswer = Omit<typeof ListedGroups.Encoded, "categories"> & {
  readonly categories: ReadonlyArray<
    Omit<(typeof ListedGroups.Encoded)["categories"][number], "connectors"> & { readonly connectors: ReadonlyArray<ConnectorAnswer> }
  >;
};

export type ConnectorResource = typeof Resource.Type;
export interface ConnectorAccount {
  readonly connectionId: string;
  readonly maybeCanonicalId: Option.Option<string>;
  readonly maybeMethod: Option.Option<string>;
  readonly maybeAccountName: Option.Option<string>;
  readonly maybeResources: Option.Option<ReadonlyArray<ConnectorResource>>;
  /** The resource types this connection's credential was signed in for, which the gate lets its functions act on. */
  readonly enabled: ReadonlyArray<RequestedResource>;
  /** Human-readable labels of workflows, repositories, or features currently using this connection. */
  readonly usedBy: ReadonlyArray<string>;
  readonly maybeUsedByItems: Option.Option<ReadonlyArray<UsedByItem>>;
  readonly status: AccountStatus;
  /** The setup steps a person does at the connector's own system (passkeys, SSH keys), done or not. */
  readonly setup: ReadonlyArray<AccountSetupStep>;
  readonly maybeFlatSteps: Option.Option<ReadonlyArray<FlatSetupStepDescriptor>>;
}
export type RepositoryAccount = typeof RepositoryAccount.Type;
/** `mount` is the name the organization's server mounts the connector's component under, which its sign-in calls name. */
export interface Connector extends Pick<typeof ListedConnector.Type, "mount" | "system" | "name" | "connectHosts" | "resourceTypes" | "maybeRepositories"> {
  readonly connectOptions: ReadonlyArray<SignInOption>;
  /** Every resource type and its declared permissions across every provider the connector implements. */
  readonly resourcePermissions: ReadonlyArray<ConnectorResourcePermission>;
  readonly connections: ReadonlyArray<ConnectorAccount>;
}
export interface ConnectorGroups {
  /** Whether the signed-in account may connect and add connectors: an owner of the organization. */
  readonly canConnect: boolean;
  readonly maybeInstallBlocked: Option.Option<string>;
  readonly categories: ReadonlyArray<{ readonly kind: string; readonly name: string; readonly connectors: ReadonlyArray<Connector> }>;
}

const isResource = (listed: ConnectorResource | RequestedResource): listed is ConnectorResource => "id" in listed;
const isRequested = (listed: ConnectorResource | RequestedResource): listed is RequestedResource => "provider" in listed;
function toAccount({
  connectionId,
  maybeCanonicalId,
  maybeMethod,
  maybeAccountName,
  maybeResources,
  maybeEnabled,
  maybeUsedByItems,
  maybeUsedBy,
  maybeStatus,
  maybeSetup,
  maybePasskeySetup,
  maybeFlatSteps,
}: typeof ListedAccount.Type): ConnectorAccount {
  const setup = decodeAccountSetup({ maybeSetup, maybePasskeySetup });
  return {
    connectionId,
    maybeCanonicalId,
    maybeMethod,
    maybeAccountName,
    setup,
    maybeFlatSteps: Option.flatMap(maybeFlatSteps, decodeFlatSteps),
    maybeResources: Option.map(maybeResources, (listed) => listed.filter(isResource)),
    enabled: Option.getOrElse(maybeEnabled, () => Option.match(maybeResources, { onNone: () => [], onSome: (listed) => listed.filter(isRequested) })),
    maybeUsedByItems,
    usedBy: Option.getOrElse(maybeUsedBy, () => []),
    status: decodeAccountStatus({ maybeStatus, setup }),
  };
}
const toConnector = ({
  connect,
  maybeConnectOptions,
  maybeResourcePermissions,
  maybeLegacyOffers,
  connections,
  ...connector
}: typeof ListedConnector.Type): Connector => {
  const rawPermissions = Option.getOrElse(
    Option.orElse(maybeResourcePermissions, () => maybeLegacyOffers),
    () => [],
  );
  return {
    ...connector,
    connectOptions: signInOptions({ connectHosts: connector.connectHosts, connect, maybeConnectOptions }),
    resourcePermissions: rawPermissions.map(({ maybePermissionCapabilities, maybeNeededFor, maybeNeededBy, ...rest }) => ({
      ...rest,
      permissionCapabilities: Option.getOrElse(maybePermissionCapabilities, () => ({})),
      neededFor: Option.getOrElse(maybeNeededFor, () => []),
      maybeNeededBy,
    })),
    connections: connections.map(toAccount),
  };
};
const readGroups = (answer: GroupsAnswer): Result.Result<ConnectorGroups, Error> =>
  Result.map(Schema.decodeUnknownResult(ListedGroups)(answer), (groups) => ({
    ...groups,
    categories: groups.categories.map((category) => ({ ...category, connectors: category.connectors.map(toConnector) })),
  }));

const groups = makeFunctionReference<"query", Record<string, never>, GroupsAnswer>("connectors:groups");
type ConnectionRequest = { mount: string; requested: ReadonlyArray<RequestedResource> } & Pick<typeof ListedAccount.Encoded, "method">;
const methodArgs = (maybeMethod: Option.Option<string>) => Option.match(maybeMethod, { onNone: () => ({}), onSome: (method) => ({ method }) });
const startSignIn = makeFunctionReference<"action", ConnectionRequest & { inputs: Record<string, string> }, unknown>("connectors:startSignIn");
const request = makeFunctionReference<"query", ConnectionRequest, { warning: string }>("connectors:request");
const pollSignIn = makeFunctionReference<"action", { mount: string; requestId: string }, unknown>("connectors:pollSignIn");
const reassign = makeFunctionReference<"mutation", { mount: string; repositoryId: string; connectionId: string }, boolean>("repositoryAccounts:reassign");
const disconnect = makeFunctionReference<"action", { connectionId: string }, { status: "disconnected" } | { status: "refused"; reason: string }>(
  "connectors:disconnect",
);

/** What is shown when Jive records no server for the organization. */
export const CONNECTORS_UNAVAILABLE = serverUnavailableProblem("connectors");

export const useOrganizationConnectorGroups = ({
  organization,
  enabled,
}: {
  readonly organization: OrganizationServer;
  readonly enabled: boolean;
}): LiveRead<ConnectorGroups> =>
  useDecodedRead(useOrganizationQuery(organization, { query: groups, args: enabled ? {} : "skip", unavailable: CONNECTORS_UNAVAILABLE }), readGroups);

export interface IndexedPackage {
  readonly name: string;
  readonly kind: "abstraction" | "connector" | "resource-provider" | "workflow";
  readonly firstSeenAt: number;
  readonly npmUrl: string;
}

const packageIndexList = makeFunctionReference<"query", { kind: IndexedPackage["kind"] }, ReadonlyArray<IndexedPackage>>("packageIndex:list");

/**
 * Each connector the organization installed, once: `connectors:groups` lists a connector under every provider it
 * implements, so GitHub appears under both git host and static site host.
 */
export function installedConnectors(groups: ConnectorGroups): ReadonlyArray<Connector> {
  const byMount = new Map<string, Connector>();
  for (const { connectors } of groups.categories)
    for (const connector of connectors) if (!byMount.has(connector.mount)) byMount.set(connector.mount, connector);
  return [...byMount.values()];
}

/** What a sign-in asking for some resources lets the new credential do, in the outside system's terms, before it starts. Not asked while there are none. */
export const useConnectorRequestWarning = ({
  organization,
  mount,
  maybeMethod,
  maybeRequested,
}: {
  readonly organization: OrganizationServer;
  readonly mount: string;
  readonly maybeMethod: Option.Option<string>;
  readonly maybeRequested: Option.Option<ReadonlyArray<RequestedResource>>;
}): LiveRead<{ warning: string }> =>
  useOrganizationQuery(
    organization,
    {
      query: request,
      args: Option.match(maybeRequested, { onNone: () => "skip" as const, onSome: (requested) => ({ mount, requested, ...methodArgs(maybeMethod) }) }),
      unavailable: CONNECTORS_UNAVAILABLE,
    },
    { cache: false },
  );

export function useConnectorKinds(): LiveRead<ReadonlyArray<{ readonly name: string }>> {
  const providers = useLiveQuery(packageIndexList, { kind: "resource-provider" });
  const abstracts = useLiveQuery(api.packageIndex.list, { kind: "abstraction" });
  return useMemo(() => mergePackageIndexReads({ providers, abstracts }), [providers, abstracts]);
}

/** Every published connector package's name, from Jive's public package index. */
export const useConnectorPackageNames = () => useLiveQuery(api.packageIndex.list, { kind: "connector" });

/** Jive's public package index: the connector kinds (their provider abstracts) and the connector packages. */
export function useConnectorIndex() {
  const abstracts = useConnectorKinds();
  const packages = useConnectorPackageNames();
  return { abstracts, packages };
}

/** One connector's sign-in on the organization's own server: a device code to approve at the outside system, polled until done. */
export function connectorSignIn(input: { readonly organization: OrganizationServer; readonly mount: string; readonly maybeMethod: Option.Option<string> }) {
  const calls = () => organizationCalls(input.organization, CONNECTORS_UNAVAILABLE);
  return {
    start: (asked: { readonly inputs: Record<string, string>; readonly requested: ReadonlyArray<RequestedResource> }) =>
      calls().action(startSignIn, {
        mount: input.mount,
        ...methodArgs(input.maybeMethod),
        inputs: asked.inputs,
        requested: asked.requested.map(({ provider, resourceType }) => ({ provider, resourceType })),
      }),
    poll: ({ requestId }: WaitingForConnector) => calls().action(pollSignIn, { mount: input.mount, requestId }),
  };
}

export async function disconnectConnection(input: { readonly organization: OrganizationServer; readonly connectionId: string }): Promise<void> {
  const reply = await organizationCalls(input.organization, CONNECTORS_UNAVAILABLE).action(disconnect, { connectionId: input.connectionId });
  if (reply.status === "refused") {
    throw new Problem({
      why: "Only organization owners can disconnect a connector account.",
      recoveryAction: "Ask an organization owner to disconnect this account.",
    });
  }
}

export async function reassignRepositoryAccount(input: {
  readonly organization: OrganizationServer;
  readonly mount: string;
  readonly repositoryId: string;
  readonly connectionId: string;
}): Promise<void> {
  const { organization, ...args } = input;
  if (!(await organizationCalls(organization, CONNECTORS_UNAVAILABLE).mutation(reassign, args))) {
    throw new Problem({
      why: "This organization’s server couldn’t reassign the repository to that account.",
      recoveryAction: "Verify the account is still connected and try again.",
    });
  }
}

/** Has the organization's server check that the organization's passkey was added to this account. */
export async function completePasskeySetup(input: {
  readonly organization: OrganizationServer;
  readonly connectionId: string;
  readonly completion: SetupCompletion;
}): Promise<PasskeyVerifyReply> {
  const { organization, ...completed } = input;
  return await completePasskeySetupOnClient(organizationCalls(organization, CONNECTORS_UNAVAILABLE), completed);
}

interface SshKeySetupRequest {
  readonly organization: OrganizationServer;
  readonly connectionId: string;
  readonly step: string;
}

export async function startSshKeySetup({ organization, ...args }: SshKeySetupRequest): Promise<SshKeyAutomationReply> {
  return readSshKeyAutomationReply(await organizationCalls(organization, CONNECTORS_UNAVAILABLE).action(startSetupStepRef, args));
}

export async function pollSshKeySetup({ organization, ...args }: SshKeySetupRequest & { readonly requestId: string }): Promise<SshKeyAutomationReply> {
  return readSshKeyAutomationReply(await organizationCalls(organization, CONNECTORS_UNAVAILABLE).action(pollSetupStepRef, args));
}

/** Has the organization's server verify that the organization's SSH public key was added to this account. */
export async function completeSshKeySetup(input: SshKeySetupRequest): Promise<CompleteSetupStepResult> {
  const { organization, connectionId, step } = input;
  return await organizationCalls(organization, CONNECTORS_UNAVAILABLE).action(completeSetupStepRef, { connectionId, step });
}
