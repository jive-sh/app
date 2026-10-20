import { Option, pipe } from "effect";
import { Query } from "effect-qb";
import { implementing, type EffectGen } from "effective-modules";
import { appModules } from "../index";
import type { CryptoError } from "../crypto/interface";
import type { DatabaseError } from "../database/interface";
import {
  ExternalSystemIntegrationConnections,
  ExternalSystemIntegrations,
  ExternalSystemTypes,
  Packages,
  SessionGrants,
  type ConnectionMetadata,
} from "../database/schema";
import type { MissingSecret } from "../secrets/interface";
import type { ConnectionRecord, IIntegrations, IntegrationRecord, SystemTypeInput, SystemTypeRecord } from "./interface";

/** Package state is joined in rather than copied, so there is one place that says what is loaded. */
const packageColumns = {
  loadedVersion: Packages.loaded_version,
  lastFetchedAt: Packages.last_fetched_at,
};

const typeColumns = {
  typeName: ExternalSystemTypes.type_name,
  interfacePackageName: ExternalSystemTypes.interface_package_name,
  interfacePackageTag: ExternalSystemTypes.interface_package_tag,
  ...packageColumns,
};

const integrationColumns = {
  integrationId: ExternalSystemIntegrations.integration_id,
  projectId: ExternalSystemIntegrations.project_id,
  name: ExternalSystemIntegrations.name,
  typeName: ExternalSystemIntegrations.type_name,
  implementingPackageName: ExternalSystemIntegrations.implementing_package_name,
  implementingPackageTag: ExternalSystemIntegrations.implementing_package_tag,
  createdAt: ExternalSystemIntegrations.created_at,
  ...packageColumns,
};

const connectionColumns = {
  connectionId: ExternalSystemIntegrationConnections.connection_id,
  integrationId: ExternalSystemIntegrationConnections.external_system_integration_id,
  metadata: ExternalSystemIntegrationConnections.metadata,
  ownerAccountId: ExternalSystemIntegrationConnections.owner_account_id,
  sessionExpiresAt: ExternalSystemIntegrationConnections.session_expires_at,
  sessionIsRenewable: ExternalSystemIntegrationConnections.session_is_renewable,
  createdAt: ExternalSystemIntegrationConnections.created_at,
};

export class IntegrationsImpl extends implementing(appModules.Integrations)
  .uses(appModules.Database, appModules.Crypto, appModules.Secrets)
  implements IIntegrations {

  *systemTypes(): EffectGen<ReadonlyArray<SystemTypeRecord>, DatabaseError> {
    return yield* this.dependencies.Database.query(pipe(
      Query.select(typeColumns),
      Query.from(ExternalSystemTypes),
      Query.innerJoin(Packages, Query.and(
        Query.eq(ExternalSystemTypes.interface_package_name, Packages.package_name),
        Query.eq(ExternalSystemTypes.interface_package_tag, Packages.package_tag),
      )),
      Query.orderBy(ExternalSystemTypes.type_name, "asc"),
    ));
  }

  *systemType(typeName: string): EffectGen<Option.Option<SystemTypeRecord>, DatabaseError> {
    return yield* this.dependencies.Database.queryOne(pipe(
      Query.select(typeColumns),
      Query.from(ExternalSystemTypes),
      Query.innerJoin(Packages, Query.and(
        Query.eq(ExternalSystemTypes.interface_package_name, Packages.package_name),
        Query.eq(ExternalSystemTypes.interface_package_tag, Packages.package_tag),
      )),
      Query.where(Query.eq(ExternalSystemTypes.type_name, typeName)),
    ));
  }

  *registerSystemType(input: SystemTypeInput): EffectGen<Option.Option<SystemTypeRecord>, DatabaseError> {
    const existing = yield* this.systemType(input.typeName);
    if (Option.isSome(existing)) return Option.none();

    yield* this.ensurePackage(input.interfacePackageName, input.interfacePackageTag);
    yield* this.dependencies.Database.mutate(Query.insert(ExternalSystemTypes, {
      type_name: input.typeName,
      interface_package_name: input.interfacePackageName,
      interface_package_tag: input.interfacePackageTag,
    }));
    return Option.some({ ...input, loadedVersion: null, lastFetchedAt: null });
  }

  /**
   * Creates the `packages` row a type or integration refers to, if it is not already there. Two of them can
   * name the same package at the same tag, and they share that row rather than each carrying a copy.
   */
  private *ensurePackage(packageName: string, packageTag: string): EffectGen<void, DatabaseError> {
    const existing = yield* this.dependencies.Database.queryOne(pipe(
      Query.select({ packageName: Packages.package_name }),
      Query.from(Packages),
      Query.where(Query.and(
        Query.eq(Packages.package_name, packageName),
        Query.eq(Packages.package_tag, packageTag),
      )),
    ));
    if (Option.isSome(existing)) return;
    yield* this.dependencies.Database.mutate(Query.insert(Packages, {
      package_name: packageName,
      package_tag: packageTag,
      // Both null until ingestion fetches it: registered, not yet loaded.
      loaded_version: null,
      last_fetched_at: null,
      created_at: new Date().toISOString(),
    }));
  }

  *list(projectId: string): EffectGen<ReadonlyArray<IntegrationRecord>, DatabaseError> {
    return yield* this.dependencies.Database.query(pipe(
      Query.select(integrationColumns),
      Query.from(ExternalSystemIntegrations),
      Query.innerJoin(Packages, Query.and(
        Query.eq(ExternalSystemIntegrations.implementing_package_name, Packages.package_name),
        Query.eq(ExternalSystemIntegrations.implementing_package_tag, Packages.package_tag),
      )),
      Query.where(Query.eq(ExternalSystemIntegrations.project_id, projectId)),
      Query.orderBy(ExternalSystemIntegrations.name, "asc"),
    ));
  }

  *byId(input: { readonly projectId: string; readonly integrationId: string }): EffectGen<Option.Option<IntegrationRecord>, DatabaseError> {
    return yield* this.dependencies.Database.queryOne(pipe(
      Query.select(integrationColumns),
      Query.from(ExternalSystemIntegrations),
      Query.innerJoin(Packages, Query.and(
        Query.eq(ExternalSystemIntegrations.implementing_package_name, Packages.package_name),
        Query.eq(ExternalSystemIntegrations.implementing_package_tag, Packages.package_tag),
      )),
      Query.where(Query.and(
        Query.eq(ExternalSystemIntegrations.integration_id, input.integrationId),
        Query.eq(ExternalSystemIntegrations.project_id, input.projectId),
      )),
    ));
  }

  *create(input: {
    readonly integrationId: string;
    readonly projectId: string;
    readonly name: string;
    readonly typeName: string;
    readonly implementingPackageName: string;
    readonly implementingPackageTag: string;
  }): EffectGen<Option.Option<IntegrationRecord>, DatabaseError> {
    // Only the id, and no join: this asks whether the name is taken, not what is loaded.
    const taken = yield* this.dependencies.Database.queryOne(pipe(
      Query.select({ integrationId: ExternalSystemIntegrations.integration_id }),
      Query.from(ExternalSystemIntegrations),
      Query.where(Query.and(
        Query.eq(ExternalSystemIntegrations.project_id, input.projectId),
        Query.eq(ExternalSystemIntegrations.name, input.name),
      )),
    ));
    if (Option.isSome(taken)) return Option.none();

    yield* this.ensurePackage(input.implementingPackageName, input.implementingPackageTag);
    const record: IntegrationRecord = {
      ...input,
      createdAt: new Date().toISOString(),
      loadedVersion: null,
      lastFetchedAt: null,
    };
    yield* this.dependencies.Database.mutate(Query.insert(ExternalSystemIntegrations, {
      integration_id: record.integrationId,
      project_id: record.projectId,
      name: record.name,
      type_name: record.typeName,
      implementing_package_name: record.implementingPackageName,
      implementing_package_tag: record.implementingPackageTag,
      created_at: record.createdAt,
    }));
    return Option.some(record);
  }

  *remove(input: { readonly projectId: string; readonly integrationId: string }): EffectGen<boolean, DatabaseError> {
    const existing = yield* this.byId(input);
    if (Option.isNone(existing)) return false;

    // Grants first, then connections, then the integration: each refers to the next, and a row left
    // pointing at something gone would be a grant nobody can see or revoke.
    yield* this.dependencies.Database.mutate(pipe(
      Query.delete(SessionGrants),
      Query.where(Query.eq(SessionGrants.external_system_integration_id, input.integrationId)),
    ));
    yield* this.dependencies.Database.mutate(pipe(
      Query.delete(ExternalSystemIntegrationConnections),
      Query.where(Query.eq(ExternalSystemIntegrationConnections.external_system_integration_id, input.integrationId)),
    ));
    yield* this.dependencies.Database.mutate(pipe(
      Query.delete(ExternalSystemIntegrations),
      Query.where(Query.eq(ExternalSystemIntegrations.integration_id, input.integrationId)),
    ));
    return true;
  }

  *connections(integrationId: string): EffectGen<ReadonlyArray<ConnectionRecord>, DatabaseError> {
    const rows = yield* this.dependencies.Database.query(pipe(
      Query.select(connectionColumns),
      Query.from(ExternalSystemIntegrationConnections),
      Query.where(Query.and(
        Query.eq(ExternalSystemIntegrationConnections.external_system_integration_id, integrationId),
        Query.isNull(ExternalSystemIntegrationConnections.revoked_at),
      )),
      Query.orderBy(ExternalSystemIntegrationConnections.created_at, "desc"),
    ));
    return rows.map((row) => ({ ...row, metadata: row.metadata as ConnectionMetadata }));
  }

  *connect(input: {
    readonly connectionId: string;
    readonly integrationId: string;
    readonly metadata: ConnectionMetadata;
    readonly payload: string;
    readonly ownerAccountId: string | null;
    readonly createdByAccountId: string;
    readonly sessionExpiresAt: string | null;
    readonly sessionIsRenewable: boolean;
  }): EffectGen<ConnectionRecord, DatabaseError | CryptoError | MissingSecret> {
    const { version, key } = yield* this.dependencies.Secrets.connectionKey();
    const sealed = yield* this.dependencies.Crypto.seal(key, input.payload);
    const createdAt = new Date().toISOString();

    yield* this.dependencies.Database.mutate(Query.insert(ExternalSystemIntegrationConnections, {
      connection_id: input.connectionId,
      external_system_integration_id: input.integrationId,
      metadata: input.metadata,
      sealed_payload: sealed,
      key_version: version,
      owner_account_id: input.ownerAccountId,
      created_by_account_id: input.createdByAccountId,
      session_expires_at: input.sessionExpiresAt,
      session_is_renewable: input.sessionIsRenewable,
      created_at: createdAt,
      revoked_at: null,
    }));

    return {
      connectionId: input.connectionId,
      integrationId: input.integrationId,
      metadata: input.metadata,
      ownerAccountId: input.ownerAccountId,
      sessionExpiresAt: input.sessionExpiresAt,
      sessionIsRenewable: input.sessionIsRenewable,
      createdAt,
    };
  }

  *disconnect(input: {
    readonly integrationId: string;
    readonly connectionId: string;
  }): EffectGen<boolean, DatabaseError> {
    const live = yield* this.connections(input.integrationId);
    if (!live.some((connection) => connection.connectionId === input.connectionId)) return false;

    yield* this.dependencies.Database.mutate(pipe(
      Query.update(ExternalSystemIntegrationConnections, { revoked_at: new Date().toISOString() }),
      Query.where(Query.eq(ExternalSystemIntegrationConnections.connection_id, input.connectionId)),
    ));
    return true;
  }
}
