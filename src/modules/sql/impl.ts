import { Effect } from "effect";
import { implementing, type EffectGen } from "effective-modules";
import { appModules } from "../index";
import type { ISqlDriver, RawRow } from "./interface";
import { SqlError } from "./interface";

/**
 * The D1 driver. D1 has no interactive transactions, only `batch`, which is why the contract offers a
 * statement list rather than begin/commit: an API promising transactions here could not keep that
 * promise.
 *
 * Tests run this same implementation against a local SQLite database that satisfies the same binding
 * interface, so there is no second driver to keep in step.
 */
export class SqlDriverImpl extends implementing(appModules.SqlDriver).uses(appModules.Bindings) implements ISqlDriver {
  *run(sql: string, params: ReadonlyArray<unknown>): EffectGen<ReadonlyArray<RawRow>, SqlError> {
    const { DB } = yield* this.dependencies.Bindings.env();
    return yield* Effect.tryPromise({
      try: async () => (await DB.prepare(sql).bind(...params.map(toDriverValue)).all<RawRow>()).results,
      catch: (cause) => new SqlError({ sql, message: messageOf(cause) }),
    });
  }

  *runBatch(
    statements: ReadonlyArray<{ readonly sql: string; readonly params: ReadonlyArray<unknown> }>,
  ): EffectGen<void, SqlError> {
    if (statements.length === 0) return;
    const { DB } = yield* this.dependencies.Bindings.env();
    yield* Effect.tryPromise({
      try: () => DB.batch(statements.map(({ sql, params }) => DB.prepare(sql).bind(...params.map(toDriverValue)))),
      catch: (cause) => new SqlError({ sql: `batch of ${statements.length} statements`, message: messageOf(cause) }),
    });
  }
}

/**
 * SQLite binds null, numbers, strings and blobs — not booleans or `undefined`. Coercing here rather than
 * in the schema keeps `Column.boolean()` usable as a boolean everywhere above this line.
 */
const toDriverValue = (value: unknown): unknown => {
  if (typeof value === "boolean") return value ? 1 : 0;
  if (value === undefined) return null;
  return value;
};

const messageOf = (cause: unknown): string => cause instanceof Error ? cause.message : String(cause);
