import { Effect, Option, pipe } from "effect";
import type { Query } from "effect-qb";
import { Executor, Renderer } from "effect-qb/sqlite";
import { effunct, implementing, type EffectGen } from "effective-modules";
import type { ISqlDriver } from "../sql/interface";
import { appModules } from "../index";
import type { AnyPlan, IDatabase } from "./interface";
import { DatabaseError } from "./interface";
import { MIGRATION } from "./schema";

/**
 * The database, built on effect-qb's SQLite executor over our own driver. The executor owns rendering
 * and row decoding; the driver owns talking to D1. Errors are flattened to one type on the way out:
 * which SQL failed belongs in a log, not in a caller's error channel, where it would invite handlers
 * to branch on database internals.
 */
export class DatabaseImpl extends implementing(appModules.Database).uses(appModules.SqlDriver) implements IDatabase {
  /**
   * Built on first use rather than in a constructor, because dependencies are not injected until after
   * construction. The executor is stateless, so one per module instance is enough.
   */
  private cached: Executor.QueryExecutor<never> | undefined;

  /**
   * Renders a plan without executing it, which only `batch` needs: the executor renders internally, but a
   * batch has to hand the whole statement list to the driver at once.
   */
  private readonly renderer = Renderer.make();

  private executor(): Executor.QueryExecutor<never> {
    if (this.cached !== undefined) return this.cached;
    const driver = this.dependencies.SqlDriver;
    this.cached = Executor.make({
      driver: Executor.driver((query) =>
        pipe(
          effunct(function* () {
            return yield* driver.run(query.sql, query.params);
          })(),
          Effect.tapError((error) => Effect.logError(`SQL failed: ${error.message}`, { sql: error.sql })),
          Effect.mapError((error) => new DatabaseError({ message: error.message })),
        )
      ),
    });
    return this.cached;
  }

  *query<Plan extends AnyPlan>(
    plan: Query.DialectCompatiblePlan<Plan, "sqlite">,
  ): EffectGen<Query.ResultRows<Plan>, DatabaseError> {
    return yield* this.execute(plan);
  }

  *queryOne<Plan extends AnyPlan>(
    plan: Query.DialectCompatiblePlan<Plan, "sqlite">,
  ): EffectGen<Option.Option<Query.ResultRow<Plan>>, DatabaseError> {
    const rows = yield* this.execute(plan);
    if (rows.length > 1) {
      return yield* Effect.fail(new DatabaseError({ message: `Expected at most one row, got ${rows.length}` }));
    }
    // `fromUndefinedOr`, not `fromNullOr`: an empty result is `undefined`, and `fromNullOr` would wrap it
    // in a `Some` that every caller would then read as a found row.
    return Option.fromUndefinedOr(rows[0]);
  }

  *mutate<Plan extends AnyPlan>(
    plan: Query.DialectCompatiblePlan<Plan, "sqlite">,
  ): EffectGen<void, DatabaseError> {
    yield* this.execute(plan);
  }

  *batch(plans: ReadonlyArray<AnyPlan>): EffectGen<void, DatabaseError> {
    if (plans.length === 0) return;
    const statements = plans.map((plan) => {
      const { sql, params } = this.renderer.render(plan as never);
      return { sql, params };
    });
    yield* pipe(
      runBatch(this.dependencies.SqlDriver, statements),
      Effect.tapError((error) => Effect.logError(`Batch of ${statements.length} statements failed: ${error.message}`)),
      Effect.mapError((error) => new DatabaseError({ message: error.message })),
    );
  }

  *migrate(): EffectGen<void, DatabaseError> {
    for (const statement of MIGRATION) {
      // The migration is a heterogeneous list of DDL plans. Each one is individually well typed where
      // it is written; widening them to a common type is what loses that, and a DDL plan returns no
      // rows for the type to have described anyway.
      yield* this.execute(statement as unknown as Parameters<typeof this.execute>[0]);
    }
    yield* Effect.logDebug(`Schema applied: ${MIGRATION.length} statements`);
  }

  /**
   * Decode failures are not the caller's business either: a row that will not decode means the stored
   * data and this schema have diverged, which is an internal fault however the query was written.
   */
  private execute<Plan extends AnyPlan>(
    plan: Query.DialectCompatiblePlan<Plan, "sqlite">,
  ): Effect.Effect<Query.ResultRows<Plan>, DatabaseError> {
    return pipe(
      this.executor().execute(plan),
      Effect.catchIf(
        (error): error is Exclude<typeof error, DatabaseError> => !(error instanceof DatabaseError),
        (error) => pipe(
          Effect.logError(`Query failed: ${describe(error)}`),
          // The detail travels on the error, not only in a log line: this becomes a defect, and a defect's
          // message is what any log drain actually shows. It never reaches a client, which sees a bare 500.
          Effect.andThen(Effect.fail(new DatabaseError({ message: `Query failed: ${describe(error)}` }))),
        ),
      ),
    ) as Effect.Effect<Query.ResultRows<Plan>, DatabaseError>;
  }
}

/** Lifts the driver's batch call into an Effect so its error can be mapped. */
const runBatch = (
  driver: ISqlDriver,
  statements: ReadonlyArray<{ readonly sql: string; readonly params: ReadonlyArray<unknown> }>,
) => effunct(function* () {
  yield* driver.runBatch(statements);
})();

/**
 * Describes whatever the executor failed with.
 *
 * `formatRowDecodeError` only accepts a decode error and throws a `TypeError` on anything else — which, in a
 * handler reached by every non-database failure, replaced the real error with a crash inside the error path.
 * Formatting is therefore attempted, not assumed.
 */
const describe = (error: unknown): string => {
  try {
    return Executor.formatRowDecodeError(error as never);
  } catch {
    if (typeof error === "object" && error !== null) {
      const parts = ["_tag", "name", "message", "sql"]
        .map((key) => (error as Record<string, unknown>)[key])
        .filter((value): value is string => typeof value === "string");
      if (parts.length > 0) return parts.join(" — ");
    }
    return String(error);
  }
};
