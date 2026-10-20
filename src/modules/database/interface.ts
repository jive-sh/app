import { Data, type Option } from "effect";
import type { Query } from "effect-qb";
import type { EffectGen } from "effective-modules";

/**
 * Typed access to the relational database. Callers build query plans from `./schema` and hand them
 * over; rendering to SQL, binding parameters, and decoding rows back into their column schemas all
 * happen here, so no application code ever writes a statement or reads an untyped row.
 */

/**
 * Any query plan. The ten unconstrained parameters are effect-qb's own plan signature; they are
 * reproduced rather than narrowed so that a plan of any shape can be passed through.
 */
export type AnyPlan = Query.QueryPlan<any, any, any, any, any, any, any, any, any, any>;

export class DatabaseError extends Data.TaggedError("DatabaseError")<{
  readonly message: string;
}> {}

export interface IDatabase {
  /** Runs a read plan and decodes every row it produced. */
  query<Plan extends AnyPlan>(
    plan: Query.DialectCompatiblePlan<Plan, "sqlite">,
  ): EffectGen<Query.ResultRows<Plan>, DatabaseError>;
  /**
   * Runs a read plan expected to match at most one row, failing if it matches more than one — a
   * lookup by a unique key that returns two rows is a corrupted database, not an empty result.
   */
  queryOne<Plan extends AnyPlan>(
    plan: Query.DialectCompatiblePlan<Plan, "sqlite">,
  ): EffectGen<Option.Option<Query.ResultRow<Plan>>, DatabaseError>;
  /** Runs a write plan, discarding anything it returns. */
  mutate<Plan extends AnyPlan>(
    plan: Query.DialectCompatiblePlan<Plan, "sqlite">,
  ): EffectGen<void, DatabaseError>;
  /**
   * Runs several write plans as one unit: D1 executes a batch inside an implicit transaction, so a failure
   * part-way rolls the whole list back.
   *
   * This is the only way to make a multi-row change atomic here. D1 has no interactive transactions, so
   * there is no begin/commit to wrap ordinary calls in — a change that must not half-apply has to be
   * expressed as a list up front. The plans are untyped because the list is heterogeneous and a write plan
   * returns no rows for a type to have described.
   */
  batch(plans: ReadonlyArray<AnyPlan>): EffectGen<void, DatabaseError>;
  /**
   * Brings an empty database up to the current schema. Every statement is `if not exists`, so this is
   * safe to run on every start — which is what local development does.
   */
  migrate(): EffectGen<void, DatabaseError>;
}
