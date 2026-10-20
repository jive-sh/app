import { Option, pipe } from "effect";
import { Query } from "effect-qb";
import { implementing, type EffectGen } from "effective-modules";
import { appModules } from "../index";
import type { DatabaseError } from "../database/interface";
import { Accounts, Passkeys } from "../database/schema";
import type { AccountRecord, IAccounts, PasskeyRecord, Writes } from "./interface";

const accountColumns = {
  accountId: Accounts.account_id,
  username: Accounts.username,
  createdAt: Accounts.created_at,
};

const passkeyColumns = {
  credentialId: Passkeys.credential_id,
  createdAt: Passkeys.created_at,
  publicKey: Passkeys.public_key,
};

export class AccountsImpl extends implementing(appModules.Accounts)
  .uses(appModules.Database)
  implements IAccounts {

  createWrites(input: { readonly accountId: string; readonly username: string }): Writes<AccountRecord> {
    const record: AccountRecord = {
      accountId: input.accountId,
      username: input.username,
      createdAt: new Date().toISOString(),
    };
    return {
      record,
      plans: [Query.insert(Accounts, {
        account_id: record.accountId,
        username: record.username,
        created_at: record.createdAt,
      })],
    };
  }

  *create(input: { readonly accountId: string; readonly username: string }): EffectGen<Option.Option<AccountRecord>, DatabaseError> {
    const existing = yield* this.byUsername(input.username);
    if (Option.isSome(existing)) return Option.none();

    const writes = this.createWrites(input);
    yield* this.dependencies.Database.batch(writes.plans);
    return Option.some(writes.record);
  }

  *byId(accountId: string): EffectGen<Option.Option<AccountRecord>, DatabaseError> {
    return yield* this.dependencies.Database.queryOne(pipe(
      Query.select(accountColumns),
      Query.from(Accounts),
      Query.where(Query.eq(Accounts.account_id, accountId)),
    ));
  }

  *byUsername(username: string): EffectGen<Option.Option<AccountRecord>, DatabaseError> {
    return yield* this.dependencies.Database.queryOne(pipe(
      Query.select(accountColumns),
      Query.from(Accounts),
      Query.where(Query.eq(Accounts.username, username)),
    ));
  }

  *byCredentialId(credentialId: string): EffectGen<Option.Option<{
    readonly account: AccountRecord;
    readonly passkey: PasskeyRecord;
  }>, DatabaseError> {
    // One join rather than two lookups: this runs on every sign-in, and a revoked credential must not
    // resolve to an account at all.
    const row = yield* this.dependencies.Database.queryOne(pipe(
      // Both tables have a `created_at`, so the join names them apart rather than letting one shadow
      // the other — a spread of the two column sets would silently drop the account's.
      Query.select({
        accountId: Accounts.account_id,
        username: Accounts.username,
        accountCreatedAt: Accounts.created_at,
        credentialId: Passkeys.credential_id,
        passkeyCreatedAt: Passkeys.created_at,
        publicKey: Passkeys.public_key,
      }),
      Query.from(Passkeys),
      Query.innerJoin(Accounts, Query.eq(Passkeys.account_id, Accounts.account_id)),
      Query.where(Query.and(
        Query.eq(Passkeys.credential_id, credentialId),
        Query.isNull(Passkeys.revoked_at),
      )),
    ));
    return Option.map(row, (found) => ({
      account: { accountId: found.accountId, username: found.username, createdAt: found.accountCreatedAt },
      passkey: {
        credentialId: found.credentialId,
        createdAt: found.passkeyCreatedAt,
        publicKey: found.publicKey,
      },
    }));
  }

  *passkeys(accountId: string): EffectGen<ReadonlyArray<PasskeyRecord>, DatabaseError> {
    return yield* this.dependencies.Database.query(pipe(
      Query.select(passkeyColumns),
      Query.from(Passkeys),
      Query.where(Query.and(
        Query.eq(Passkeys.account_id, accountId),
        Query.isNull(Passkeys.revoked_at),
      )),
      Query.orderBy(Passkeys.created_at, "desc"),
    ));
  }

  addPasskeyWrites(input: {
    readonly accountId: string;
    readonly credentialId: string;
    readonly publicKey: string;
  }): Writes<PasskeyRecord> {
    const record: PasskeyRecord = {
      credentialId: input.credentialId,
      createdAt: new Date().toISOString(),
      publicKey: input.publicKey,
    };
    return {
      record,
      plans: [Query.insert(Passkeys, {
        credential_id: record.credentialId,
        account_id: input.accountId,
        public_key: record.publicKey,
        created_at: record.createdAt,
        revoked_at: null,
      })],
    };
  }

  *addPasskey(input: {
    readonly accountId: string;
    readonly credentialId: string;
    readonly publicKey: string;
  }): EffectGen<PasskeyRecord, DatabaseError> {
    const writes = this.addPasskeyWrites(input);
    yield* this.dependencies.Database.batch(writes.plans);
    return writes.record;
  }

  *revokePasskey(input: {
    readonly accountId: string;
    readonly credentialId: string;
  }): EffectGen<boolean, DatabaseError> {
    const active = yield* this.passkeys(input.accountId);
    if (!active.some((passkey) => passkey.credentialId === input.credentialId)) return false;
    if (active.length <= 1) return false;

    yield* this.dependencies.Database.mutate(pipe(
      Query.update(Passkeys, { revoked_at: new Date().toISOString() }),
      Query.where(Query.and(
        Query.eq(Passkeys.credential_id, input.credentialId),
        Query.eq(Passkeys.account_id, input.accountId),
      )),
    ));
    return true;
  }
}
