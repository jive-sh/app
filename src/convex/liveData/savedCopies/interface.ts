import { Context, type Effect, type Option } from "effect";

/** Whose copies these are. A copy is only ever read back for the account it was saved for. */
export interface Owner {
  readonly username: string;
  readonly createdAt: number;
}

/** A live query's answer, by the server it came from, the query's name and its arguments. */
export interface CopyName {
  readonly server: string;
  readonly query: string;
  readonly args: Readonly<Record<string, unknown>>;
}

/** A saved copy, and when it was saved: none for a copy an earlier version saved without saying. */
export interface SavedAnswer {
  readonly value: unknown;
  readonly maybeSavedAt: Option.Option<number>;
}

/**
 * The copies of live queries this device keeps for the signed-in account, so the next launch can show them at once.
 * Storage that fails costs a copy, never the page, so nothing here fails. A deletion that fails is tried a few times.
 */
export interface ISavedCopies {
  /** The account whose copies an earlier launch left here. */
  getSavedOwner(): Effect.fn.Return<Option.Option<Owner>>;
  /** Reads and saves for this account from now on, and deletes every other account's copies. */
  open(owner: Owner): Effect.fn.Return<void>;
  /** The saved copy, unless its shape is no longer the one the running version reads. */
  get(name: CopyName): Effect.fn.Return<Option.Option<SavedAnswer>>;
  /** Saves the answer with when it arrived. */
  save(name: CopyName, answer: { readonly value: unknown; readonly savedAt: number }): Effect.fn.Return<void>;
  remove(name: CopyName): Effect.fn.Return<void>;
  /** The servers this account has saved copies of. */
  getSavedServers(): Effect.fn.Return<ReadonlyArray<string>>;
  /** Deletes the server's copies. Those that can't be deleted are never read again, and the next launch deletes them first. */
  removeServer(server: string): Effect.fn.Return<void>;
  /** Deletes every copy and saves none until an account is opened. False when some may still be here. */
  close(): Effect.fn.Return<boolean>;
}

export class SavedCopies extends Context.Service<SavedCopies, ISavedCopies>()("SavedCopies") {}
