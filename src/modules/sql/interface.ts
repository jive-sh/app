import { Data } from "effect";
import type { EffectGen } from "effective-modules";

/**
 * The narrowest contract that both Cloudflare D1 and an in-process SQLite database satisfy: take a
 * statement and its bound parameters, hand back rows. Everything typed — tables, plans, decoding —
 * sits above this, so swapping the database out for a test never reaches application code.
 */

/** A row exactly as the database returned it, before any schema decoding. */
export type RawRow = { readonly [column: string]: unknown };

export class SqlError extends Data.TaggedError("SqlError")<{
  /** The statement that failed, kept for logs. Parameters are deliberately not included. */
  readonly sql: string;
  readonly message: string;
}> {}

export interface ISqlDriver {
  /** Runs one statement and returns every row it produced, which may be none. */
  run(sql: string, params: ReadonlyArray<unknown>): EffectGen<ReadonlyArray<RawRow>, SqlError>;
  /**
   * Runs several statements in order, as one unit where the driver supports it. Used by migrations,
   * which must not leave the schema half-applied.
   */
  runBatch(statements: ReadonlyArray<{ readonly sql: string; readonly params: ReadonlyArray<unknown> }>): EffectGen<void, SqlError>;
}
