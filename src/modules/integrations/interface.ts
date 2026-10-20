import type { Option } from "effect";
import type { EffectGen } from "effective-modules";
import type { DatabaseError } from "../database/interface";
import type { ConnectionMetadata } from "../database/schema";
import type { CryptoError } from "../crypto/interface";
import type { MissingSecret } from "../secrets/interface";

/**
 * External system types, the integrations a project configures against them, and the live connections
 * that hold credentials.
 *
 * The credential payload crosses this boundary as plaintext and is sealed before it is stored. Nothing
 * above this module ever handles ciphertext, and nothing below it ever handles plaintext.
 *
 * Both a type and an integration name a package at a tag, and the `packages` row behind that pair is created
 * on demand here. Keeping it a row of its own is what gives ingestion somewhere to record what it loaded;
 * until ingestion exists, the row is created empty and never updated.
 */

/** A package at a tag, and what is known about the copy currently in use. */
export interface PackageState {
  /** The concrete version the tag resolved to when it was last fetched; null before the first fetch. */
  readonly loadedVersion: string | null;
  readonly lastFetchedAt: string | null;
}

export interface SystemTypeRecord extends PackageState {
  readonly typeName: string;
  readonly interfacePackageName: string;
  readonly interfacePackageTag: string;
}

/** What registering a type needs. The package state is not supplied; ingestion fills it in later. */
export interface SystemTypeInput {
  readonly typeName: string;
  readonly interfacePackageName: string;
  readonly interfacePackageTag: string;
}

export interface IntegrationRecord extends PackageState {
  readonly integrationId: string;
  readonly projectId: string;
  readonly name: string;
  readonly typeName: string;
  readonly implementingPackageName: string;
  readonly implementingPackageTag: string;
  readonly createdAt: string;
}

export interface ConnectionRecord {
  readonly connectionId: string;
  readonly integrationId: string;
  readonly metadata: ConnectionMetadata;
  readonly ownerAccountId: string | null;
  readonly sessionExpiresAt: string | null;
  readonly sessionIsRenewable: boolean;
  readonly createdAt: string;
}

export interface IIntegrations {
  systemTypes(): EffectGen<ReadonlyArray<SystemTypeRecord>, DatabaseError>;
  systemType(typeName: string): EffectGen<Option.Option<SystemTypeRecord>, DatabaseError>;
  /** Registers a system type. `None` means that name is already registered. */
  registerSystemType(input: SystemTypeInput): EffectGen<Option.Option<SystemTypeRecord>, DatabaseError>;

  list(projectId: string): EffectGen<ReadonlyArray<IntegrationRecord>, DatabaseError>;
  /** Scoped by project on purpose: an id from another project must read as absent, not as forbidden. */
  byId(input: { readonly projectId: string; readonly integrationId: string }): EffectGen<Option.Option<IntegrationRecord>, DatabaseError>;
  /** Creates an integration. `None` means the name is taken within that project. */
  create(input: {
    readonly integrationId: string;
    readonly projectId: string;
    readonly name: string;
    readonly typeName: string;
    readonly implementingPackageName: string;
    readonly implementingPackageTag: string;
  }): EffectGen<Option.Option<IntegrationRecord>, DatabaseError>;
  /**
   * Removes an integration and everything that depended on it: its connections, and every grant any
   * session held against it. `false` means it did not exist.
   */
  remove(input: { readonly projectId: string; readonly integrationId: string }): EffectGen<boolean, DatabaseError>;

  /** Live connections, newest first. Revoked ones are kept but never returned. */
  connections(integrationId: string): EffectGen<ReadonlyArray<ConnectionRecord>, DatabaseError>;
  /** Seals the payload and records the connection. The plaintext is not retained. */
  connect(input: {
    readonly connectionId: string;
    readonly integrationId: string;
    readonly metadata: ConnectionMetadata;
    readonly payload: string;
    readonly ownerAccountId: string | null;
    readonly createdByAccountId: string;
    readonly sessionExpiresAt: string | null;
    readonly sessionIsRenewable: boolean;
  }): EffectGen<ConnectionRecord, DatabaseError | CryptoError | MissingSecret>;
  /** Revokes a connection. `false` means it did not exist, or was already revoked. */
  disconnect(input: {
    readonly integrationId: string;
    readonly connectionId: string;
  }): EffectGen<boolean, DatabaseError>;
}
