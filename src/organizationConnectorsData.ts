import { api } from "@jive-sh/server-client";
import type { ConvexReactClient } from "convex/react";
import { makeFunctionReference, type FunctionReference } from "convex/server";
import { ConvexError, convexToJson } from "convex/values";
import { useCallback, useMemo, useRef, useSyncExternalStore } from "react";
import type { ConnectorOffer, RequestedResource } from "./connectorResources";
import { decodePasskeySetup, markPasskeyVerifiedOnClient, type MarkPasskeyVerifiedResult, type PasskeySetup } from "./connectorPasskeySetup";
import type { ConnectorConnectDeclaration, ConnectorSignInResult, WaitingForConnector } from "./connectorSignIn";
import { useLiveQuery } from "./liveQueries";
import { Problem } from "./problem";
import { organizationServers } from "./server";
import type { Organization } from "./session";

/**
 * An organization's connectors, read from and signed in on the organization's own server, which installs them
 * (`connectors:groups`, `connectors:startSignIn`, `connectors:pollSignIn` there), with the token Jive's server signs
 * for the signed-in account (`organizationServers`). Jive's own server keeps no connector data.
 */

export type { MarkPasskeyVerifiedResult, PasskeySetup };

export type ConnectorResource = { readonly type: string; readonly id: string; readonly name: string; readonly url?: string };
export type ConnectorAccount = {
  readonly connectionId: string;
  readonly accountName: string | null;
  readonly resources: ReadonlyArray<ConnectorResource> | null;
  /** The resource types this connection's credential was signed in for, which the gate lets its functions act on. */
  readonly enabled: ReadonlyArray<RequestedResource>;
  /** Optional passkey-backed 2FA setup state reported by org servers supporting automated 2FA. */
  readonly passkeySetup?: PasskeySetup;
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

type ListedAccount = Omit<ConnectorAccount, "resources" | "enabled" | "passkeySetup"> & {
  readonly resources: ReadonlyArray<ConnectorResource | RequestedResource> | null;
  readonly enabled?: ReadonlyArray<RequestedResource>;
  readonly passkeySetup?: PasskeySetup | null;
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

export type OrganizationServerRead<T> =
  | { readonly status: "pending" }
  | { readonly status: "success"; readonly data: T }
  | { readonly status: "error"; readonly error: Error };

const PENDING = { status: "pending" } as const;

/** The client for the organization's own server, or undefined when Jive records no server for it. */
export function organizationServerOf(organization: Pick<Organization, "name" | "convexServer">): ConvexReactClient | undefined {
  const url = organization.convexServer?.url;
  return url === undefined ? undefined : organizationServers.clientFor({ organization: organization.name, url });
}

/**
 * A live query of the organization's own server, one that takes no arguments, as `useLiveQuery` answers one of Jive's.
 * Convex's hooks read the client of the nearest provider, which is Jive's, so this watches the organization's client
 * itself. A snapshot is the same object until the query's result changes, as React requires.
 */
export function useOrganizationServerQuery<Args extends Record<string, unknown>, Result>(input: {
  readonly client: ConvexReactClient | undefined;
  readonly query: FunctionReference<"query", "public", Args, Result>;
  readonly enabled: boolean;
  /** The query's arguments; none for a query that takes none. A change of their value, not of the object, reads again. */
  readonly args?: Args;
}): OrganizationServerRead<Result> {
  const { client, query, enabled } = input;
  const argsKey = JSON.stringify(input.args ?? {});
  const watch = useMemo(
    // Convex types arguments through a conditional TypeScript can't resolve for a generic query; the query's own type fixed them already.
    () => client === undefined || !enabled ? undefined : client.watchQuery(query as FunctionReference<"query", "public", Record<string, unknown>, Result>, JSON.parse(argsKey) as Record<string, unknown>),
    [client, query, enabled, argsKey],
  );
  const last = useRef<{ readonly raw: unknown; readonly read: OrganizationServerRead<Result> }>(undefined);
  const subscribe = useCallback((changed: () => void) => watch === undefined ? () => undefined : watch.onUpdate(changed), [watch]);
  const snapshot = (): OrganizationServerRead<Result> => {
    if (watch === undefined) return PENDING;
    let read: OrganizationServerRead<Result>;
    let raw: unknown;
    try {
      const result = watch.localQueryResult();
      raw = result;
      read = result === undefined ? PENDING : { status: "success", data: result };
    } catch (cause) {
      const error = cause instanceof Error ? cause : new Error(String(cause));
      // Convex creates a new Error each time the same failed query is read.
      raw = JSON.stringify([error.name, error.message, error instanceof ConvexError ? convexToJson(error.data) : null]);
      read = { status: "error", error };
    }
    if (last.current?.read.status === read.status && last.current.raw === raw) return last.current.read;
    last.current = { raw, read };
    return read;
  };
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}

export function useOrganizationConnectorGroups({ organization, enabled = true }: { readonly organization: Pick<Organization, "name" | "convexServer">; readonly enabled?: boolean }): OrganizationServerRead<ConnectorGroups> {
  const client = organizationServerOf(organization);
  const read = useOrganizationServerQuery({ client, query: groups, enabled });
  return useMemo(() => {
    if (client === undefined && enabled) return { status: "error", error: new Problem("Connectors unavailable") };
    if (read.status !== "success") return read;
    return {
      status: "success",
      data: {
        ...read.data,
        categories: read.data.categories.map((category) => ({
          ...category,
          connectors: category.connectors.map((connector) => ({
            ...connector,
            offers: connector.offers ?? [],
            connections: connector.connections.map((account) => {
              const passkeySetup = decodePasskeySetup(account.passkeySetup);
              return {
                connectionId: account.connectionId,
                accountName: account.accountName,
                resources: account.resources?.filter((resource) => "id" in resource) ?? null,
                enabled: account.enabled ?? account.resources?.filter((resource) => "provider" in resource) ?? [],
                ...(passkeySetup === undefined ? {} : { passkeySetup }),
              };
            }),
          })),
        })),
      },
    };
  }, [client, enabled, read]);
}

/** A provider kind's abstract, by the name it has from jive-abstract-connector 0.10.0 on and by the name it had before. */
const providerAbstractPrefixes = ["jive-abstract-resource-provider-", "jive-abstract-connector-"];

export function connectorKinds(packages: ReadonlyArray<{ readonly name: string }>): string[] {
  return [...new Set(packages.flatMap(({ name }) => providerAbstractPrefixes.flatMap((prefix) =>
    name.startsWith(prefix) && name.length > prefix.length ? [name.slice(prefix.length)] : [])))].sort();
}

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
}): OrganizationServerRead<{ warning: string }> {
  const client = organizationServerOf(input.organization);
  return useOrganizationServerQuery({
    client, query: request, enabled: input.requested !== undefined,
    args: { mount: input.mount, requested: input.requested ?? [] },
  });
}

export const useConnectorKinds = () => useLiveQuery(api.packageIndex.list, { kind: "abstraction" });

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
  const client = () => {
    const found = organizationServerOf(input.organization);
    if (found === undefined) throw new Problem("Connectors unavailable");
    return found;
  };
  return {
    start: (asked: { readonly inputs: Record<string, string>; readonly requested: ReadonlyArray<RequestedResource> }) =>
      client().action(startSignIn, {
        mount: input.mount, inputs: asked.inputs,
        requested: asked.requested.map(({ provider, resourceType }) => ({ provider, resourceType })),
      }),
    poll: ({ requestId }: WaitingForConnector) => client().action(pollSignIn, { mount: input.mount, requestId }),
  };
}

export async function disconnectConnection(input: { readonly organization: Pick<Organization, "name" | "convexServer">; readonly connectionId: string }): Promise<void> {
  const client = organizationServerOf(input.organization);
  if (client === undefined) throw new Problem("Connectors unavailable");
  const reply = await client.action(disconnect, { connectionId: input.connectionId });
  if (reply.status === "refused") throw new Problem("Not allowed");
}

export async function reassignRepositoryAccount(input: {
  readonly organization: Pick<Organization, "name" | "convexServer">;
  readonly mount: string;
  readonly repositoryId: string;
  readonly connectionId: string;
}): Promise<void> {
  const { organization, ...args } = input;
  const client = organizationServerOf(organization);
  if (client === undefined) throw new Problem("Connectors unavailable");
  if (!await client.mutation(reassign, args)) throw new Problem("Couldn’t change the repository’s account");
}

/** Verify on the organization's server that an org passkey was registered for this connection. */
export async function markPasskeyVerified(input: {
  readonly organization: Pick<Organization, "name" | "convexServer">;
  readonly connectionId: string;
}): Promise<MarkPasskeyVerifiedResult> {
  const client = organizationServerOf(input.organization);
  if (client === undefined) throw new Problem("Connectors unavailable");
  return await markPasskeyVerifiedOnClient(client, input.connectionId);
}
