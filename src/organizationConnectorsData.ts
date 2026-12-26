import { api } from "@jive-sh/server-client";
import { organizationCalls } from "./convex";
import { makeFunctionReference } from "./convex/functions";
import { useMemo } from "react";
import { connectorKinds, mergePackageIndexReads } from "./connectorKinds";
import type { ConnectorOffer, RequestedResource } from "./connectorResources";
import { type AccountStatus, decodeAccountStatus } from "./connectorAccountStatus";
import { completePasskeySetupOnClient, decodeAccountSetup, type PasskeySetup, type PasskeyVerifyReply, type SetupCompletion } from "./connectorPasskeySetup";
import type { ConnectorConnectDeclaration, ConnectorSignInResult, WaitingForConnector } from "./connectorSignIn";
import { hasData, type LiveRead, useLiveQuery, useOrganizationQuery } from "./liveQueries";
import { Problem } from "./problem";
import type { Organization } from "./session";

/**
 * An organization's connectors, read from and signed in on the organization's own server, which installs them
 * (`connectors:groups`, `connectors:startSignIn`, `connectors:pollSignIn` there), with the token Jive's server signs
 * for the signed-in account (`convex/`). Jive's own server keeps no connector data.
 */

export type { PasskeySetup };

export type ConnectorResource = { readonly type: string; readonly id: string; readonly name: string; readonly url?: string };
export type ConnectorAccount = {
  readonly connectionId: string;
  readonly accountName: string | null;
  readonly resources: ReadonlyArray<ConnectorResource> | null;
  /** The resource types this connection's credential was signed in for, which the gate lets its functions act on. */
  readonly enabled: ReadonlyArray<RequestedResource>;
  readonly status: AccountStatus;
  /** The passkey steps a person does at the connector's own system, done or not. */
  readonly setup: ReadonlyArray<PasskeySetup>;
};
export type RepositoryAccount = { readonly id: string; readonly name: string; readonly connectionId: string | null };
export type Connector = {
  /** The name the organization's server mounts the connector's component under, which its sign-in calls name. */
  readonly mount: string;
  readonly system: string;
  readonly name: string;
  readonly connectHosts: ReadonlyArray<"app" | "extension">;
  readonly connect: ConnectorConnectDeclaration | null;
  readonly resourceTypes: ReadonlyArray<string>;
  /** Every resource type of every provider the connector implements, one checkbox each on its page. */
  readonly offers: ReadonlyArray<ConnectorOffer>;
  readonly connections: ReadonlyArray<ConnectorAccount>;
  readonly repositories?: ReadonlyArray<RepositoryAccount>;
};
export type ConnectorGroups = {
  /** Whether the signed-in account may connect and add connectors: an owner of the organization. */
  readonly canConnect: boolean;
  readonly installBlocked?: string;
  readonly categories: ReadonlyArray<{ readonly kind: string; readonly name: string; readonly connectors: ReadonlyArray<Connector> }>;
};

/**
 * Whether the app can run this connector's sign-in: in the app, by a device code, the one kind the organization's server
 * signs in today. A redirect (oauth-pkce) sign-in waits for the shared callback's design; when the server signs those
 * in, this admits them and `ConnectorConnection` already shows their step.
 */
export const signsInHere = (connector: Connector): connector is Connector & { readonly connect: ConnectorConnectDeclaration } =>
  connector.connect !== null && connector.connect.steps[0].kind === "device-code" && connector.connectHosts.includes("app");

type ListedAccount = Pick<ConnectorAccount, "connectionId" | "accountName"> & {
  readonly resources: ReadonlyArray<ConnectorResource | RequestedResource> | null;
  readonly enabled?: ReadonlyArray<RequestedResource>;
  readonly status?: unknown;
  readonly setup?: unknown;
  readonly passkeySetup?: unknown;
};
type ListedGroups = Omit<ConnectorGroups, "categories"> & {
  readonly categories: ReadonlyArray<Omit<ConnectorGroups["categories"][number], "connectors"> & {
    readonly connectors: ReadonlyArray<Omit<Connector, "connections" | "offers"> & {
      readonly offers?: ReadonlyArray<ConnectorOffer>;
      readonly connections: ReadonlyArray<ListedAccount>;
    }>;
  }>;
};

const groups = makeFunctionReference<"query", Record<string, never>, ListedGroups>("connectors:groups");
const startSignIn = makeFunctionReference<"action", { mount: string; inputs: Record<string, string>; requested: ReadonlyArray<RequestedResource> }, ConnectorSignInResult>("connectors:startSignIn");
const request = makeFunctionReference<"query", { mount: string; requested: ReadonlyArray<RequestedResource> }, { warning: string }>("connectors:request");
const pollSignIn = makeFunctionReference<"action", { mount: string; requestId: string }, ConnectorSignInResult>("connectors:pollSignIn");
const reassign = makeFunctionReference<"mutation", { mount: string; repositoryId: string; connectionId: string }, boolean>("repositoryAccounts:reassign");
const disconnect = makeFunctionReference<"action", { connectionId: string }, { status: "disconnected" } | { status: "refused"; reason: string }>("connectors:disconnect");

/** What is shown when Jive records no server for the organization. */
export const CONNECTORS_UNAVAILABLE = "Connectors unavailable";

export function useOrganizationConnectorGroups({ organization, enabled = true }: { readonly organization: Pick<Organization, "name" | "convexServer">; readonly enabled?: boolean }): LiveRead<ConnectorGroups> {
  const read = useOrganizationQuery(organization, { query: groups, args: enabled ? {} : "skip", unavailable: CONNECTORS_UNAVAILABLE });
  return useMemo(() => {
    if (!hasData(read)) return read;
    return {
      ...read,
      data: {
        ...read.data,
        categories: read.data.categories.map((category) => ({
          ...category,
          connectors: category.connectors.map((connector) => ({
            ...connector,
            offers: connector.offers ?? [],
            connections: connector.connections.map((account) => {
              const setup = decodeAccountSetup(account);
              return {
                connectionId: account.connectionId,
                accountName: account.accountName,
                resources: account.resources?.filter((resource) => "id" in resource) ?? null,
                enabled: account.enabled ?? account.resources?.filter((resource) => "provider" in resource) ?? [],
                status: decodeAccountStatus({ status: account.status, setup }),
                setup,
              };
            }),
          })),
        })),
      },
    };
  }, [read]);
}

export { connectorKinds, mergePackageIndexReads };

export type IndexedPackage = {
  readonly name: string;
  readonly kind: "abstraction" | "connector" | "resource-provider" | "workflow";
  readonly firstSeenAt: number;
  readonly npmUrl: string;
};

const packageIndexList = makeFunctionReference<
  "query",
  { kind?: IndexedPackage["kind"] },
  ReadonlyArray<IndexedPackage>
>("packageIndex:list");

/**
 * Each connector the organization installed, once: `connectors:groups` lists a connector under every provider it
 * implements, so GitHub appears under both git host and static site host.
 */
export function installedConnectors(groups: ConnectorGroups): ReadonlyArray<Connector> {
  const byMount = new Map<string, Connector>();
  for (const { connectors } of groups.categories) for (const connector of connectors) if (!byMount.has(connector.mount)) byMount.set(connector.mount, connector);
  return [...byMount.values()];
}

/** What a sign-in asking for `requested` lets the new credential do, in the outside system's terms, before it starts. */
export function useConnectorRequestWarning(input: {
  readonly organization: Pick<Organization, "name" | "convexServer">;
  readonly mount: string;
  readonly requested: ReadonlyArray<RequestedResource> | undefined;
}): LiveRead<{ warning: string }> {
  return useOrganizationQuery(input.organization, {
    query: request, args: input.requested === undefined ? "skip" : { mount: input.mount, requested: input.requested },
    unavailable: CONNECTORS_UNAVAILABLE, cache: false,
  });
}

export function useConnectorKinds(): LiveRead<ReadonlyArray<{ readonly name: string }>> {
  const providers = useLiveQuery(packageIndexList, { kind: "resource-provider" });
  const abstracts = useLiveQuery(api.packageIndex.list, { kind: "abstraction" });
  return useMemo(() => mergePackageIndexReads({ providers, abstracts }), [providers, abstracts]);
}

/** Every published connector package's name, from Jive's public package index. */
export const useConnectorPackageNames = () => useLiveQuery(api.packageIndex.list, { kind: "connector" });

export const useConnectorPackages = (kind: string | undefined) =>
  useLiveQuery(api.packageIndex.list, kind === undefined ? "skip" : { kind: "connector" });

/** Jive's public package index: the connector kinds (their provider abstracts) and the connector packages. */
export function useConnectorIndex(kind: string | undefined) {
  const abstracts = useConnectorKinds();
  const packages = useConnectorPackages(kind);
  return { abstracts, packages };
}

/** One connector's sign-in on the organization's own server: a device code to approve at the outside system, polled until done. */
export function connectorSignIn(input: { readonly organization: Pick<Organization, "name" | "convexServer">; readonly mount: string }) {
  const calls = () => organizationCalls(input.organization, CONNECTORS_UNAVAILABLE);
  return {
    start: (asked: { readonly inputs: Record<string, string>; readonly requested: ReadonlyArray<RequestedResource> }) =>
      calls().action(startSignIn, {
        mount: input.mount, inputs: asked.inputs,
        requested: asked.requested.map(({ provider, resourceType }) => ({ provider, resourceType })),
      }),
    poll: ({ requestId }: WaitingForConnector) => calls().action(pollSignIn, { mount: input.mount, requestId }),
  };
}

export async function disconnectConnection(input: { readonly organization: Pick<Organization, "name" | "convexServer">; readonly connectionId: string }): Promise<void> {
  const reply = await organizationCalls(input.organization, CONNECTORS_UNAVAILABLE).action(disconnect, { connectionId: input.connectionId });
  if (reply.status === "refused") throw new Problem("Not allowed");
}

export async function reassignRepositoryAccount(input: {
  readonly organization: Pick<Organization, "name" | "convexServer">;
  readonly mount: string;
  readonly repositoryId: string;
  readonly connectionId: string;
}): Promise<void> {
  const { organization, ...args } = input;
  if (!await organizationCalls(organization, CONNECTORS_UNAVAILABLE).mutation(reassign, args)) throw new Problem("Couldn’t change the repository’s account");
}

/** Has the organization's server check that the organization's passkey was added to this account. */
export async function completePasskeySetup(input: {
  readonly organization: Pick<Organization, "name" | "convexServer">;
  readonly connectionId: string;
  readonly completion: SetupCompletion;
}): Promise<PasskeyVerifyReply> {
  const { organization, ...completed } = input;
  return await completePasskeySetupOnClient(organizationCalls(organization, CONNECTORS_UNAVAILABLE), completed);
}
