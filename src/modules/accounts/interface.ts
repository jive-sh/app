import type { Option } from "effect";
import type { EffectGen } from "effective-modules";
import type { AnyPlan, DatabaseError } from "../database/interface";

/**
 * Accounts and their passkeys. An account has no password and no email: its passkeys are the whole of
 * its identity, which is why the only rule enforced here beyond storage is that the last usable passkey
 * cannot be removed.
 *
 * A passkey has no stored name. A readable one is derived from the credential id, so storing it would be a
 * second copy of something already here.
 */

export interface AccountRecord {
  readonly accountId: string;
  readonly username: string;
  readonly createdAt: string;
}

export interface PasskeyRecord {
  readonly credentialId: string;
  readonly createdAt: string;
  readonly publicKey: string;
}

/**
 * A record and the writes that would store it, without performing them.
 *
 * These exist so a change spanning several tables can be handed to `Database.batch` as one unit. The
 * executing methods below are written in terms of them, so there is one definition of each write rather
 * than a batched copy that can drift from the direct one.
 */
export interface Writes<Record> {
  readonly record: Record;
  readonly plans: ReadonlyArray<AnyPlan>;
}

export interface IAccounts {
  /** The writes that create an account. Performs no uniqueness check; `create` does that. */
  createWrites(input: { readonly accountId: string; readonly username: string }): Writes<AccountRecord>;
  addPasskeyWrites(input: {
    readonly accountId: string;
    readonly credentialId: string;
    readonly publicKey: string;
  }): Writes<PasskeyRecord>;
  /** Creates an account. `None` means the username is taken. */
  create(input: { readonly accountId: string; readonly username: string }): EffectGen<Option.Option<AccountRecord>, DatabaseError>;
  byId(accountId: string): EffectGen<Option.Option<AccountRecord>, DatabaseError>;
  byUsername(username: string): EffectGen<Option.Option<AccountRecord>, DatabaseError>;
  /**
   * Resolves a presented credential to the account that owns it. This is how a usernameless sign-in
   * works: the authenticator names the credential, and the credential names the account.
   */
  byCredentialId(credentialId: string): EffectGen<Option.Option<{
    readonly account: AccountRecord;
    readonly passkey: PasskeyRecord;
  }>, DatabaseError>;
  /** Active passkeys, newest first. Revoked ones are kept but never returned. */
  passkeys(accountId: string): EffectGen<ReadonlyArray<PasskeyRecord>, DatabaseError>;
  addPasskey(input: {
    readonly accountId: string;
    readonly credentialId: string;
    readonly publicKey: string;
  }): EffectGen<PasskeyRecord, DatabaseError>;
  /**
   * Revokes a passkey. `false` means it was the account's last one and was kept: an account with no
   * passkey can never be signed into again, so this is refused rather than merely warned about.
   */
  revokePasskey(input: {
    readonly accountId: string;
    readonly credentialId: string;
  }): EffectGen<boolean, DatabaseError>;
}
