import { Database } from "bun:sqlite";
import { implementing, type EffectGen } from "effective-modules";
import type { D1Database, D1PreparedStatement, KVNamespace, WorkerEnv } from "../bindings";
import { appModules } from "../modules";
import type { IBindings } from "../modules/bindings/interface";

/**
 * Bindings backed by an in-process SQLite database and a plain map.
 *
 * These implement the same `D1Database` and `KVNamespace` interfaces the Worker is given, so the SQL and
 * key-value modules under test are the ones that run in production — only the thing behind them changes.
 * Nothing here is reachable from the Worker's import graph.
 */

/**
 * A statement also carries a synchronous way to run itself, which `batch` needs.
 *
 * `all` is async, and an error thrown inside an async function becomes a rejected promise rather than an
 * exception — so a synchronous SQLite transaction wrapped around `all` could never see a failure, and would
 * commit a batch that had actually failed. The batch path therefore runs the statement synchronously.
 */
const RUN_SYNC = Symbol("runSync");

interface TestStatement extends D1PreparedStatement {
  readonly [RUN_SYNC]: () => void;
}

const d1Over = (database: Database): D1Database => ({
  prepare: (sql: string): D1PreparedStatement => {
    const params: Array<unknown> = [];
    const statement: TestStatement = {
      bind: (...values: ReadonlyArray<unknown>) => {
        params.push(...values);
        return statement;
      },
      all: (async () => ({
        results: database.prepare(sql).all(...(params as Array<never>)),
      })) as D1PreparedStatement["all"],
      [RUN_SYNC]: () => {
        database.prepare(sql).run(...(params as Array<never>));
      },
    };
    return statement;
  },
  // D1 runs a batch inside an implicit transaction, so this must too. A harness more forgiving than
  // production would let a non-atomic change pass here and fail only once deployed.
  batch: async (statements) => {
    database.transaction(() => {
      for (const statement of statements) (statement as TestStatement)[RUN_SYNC]();
    })();
  },
});

const kvOverMap = (): KVNamespace => {
  const entries = new Map<string, { readonly value: string; readonly expiresAt: number }>();
  return {
    get: async (key) => {
      const entry = entries.get(key);
      if (entry === undefined) return null;
      if (entry.expiresAt <= Date.now()) {
        entries.delete(key);
        return null;
      }
      return entry.value;
    },
    put: async (key, value, options) => {
      entries.set(key, { value, expiresAt: Date.now() + (options?.expirationTtl ?? 60) * 1000 });
    },
    delete: async (key) => {
      entries.delete(key);
    },
  };
};

/** A 32-byte key of a known value. Test-only, and never the shape a deployment's key takes. */
const TEST_CONNECTION_KEY = `1:${btoa(String.fromCharCode(...new Uint8Array(32).fill(7)))}`;

/** Assets are never fetched in a test: every test request is for the API. */
const noAssets = (): WorkerEnv["ASSETS"] => ({
  fetch: async () => new Response("the test environment serves no assets", { status: 404 }),
});

export const testEnv = (overrides?: Partial<WorkerEnv>): WorkerEnv => ({
  DB: d1Over(new Database(":memory:")),
  EPHEMERAL: kvOverMap(),
  ASSETS: noAssets(),
  CONNECTION_KEY: TEST_CONNECTION_KEY,
  // One origin for both by default, which is the simpler of the two modes; a test that cares about the
  // split-origin behaviour overrides API_DOMAIN.
  WEBSITE_DOMAIN: "localhost:5173",
  API_DOMAIN: "localhost:5173",
  ...overrides,
});

/** Builds a fresh, empty database per layer construction, so tests cannot leak state into each other. */
export class TestBindingsImpl extends implementing(appModules.Bindings) implements IBindings {
  private readonly value = testEnv();

  *env(): EffectGen<WorkerEnv, never> {
    return this.value;
  }
}

/**
 * Bindings with the API on its own host, for the cross-origin behaviour. A separate class because a module
 * implementation is constructed by its layer and takes no arguments.
 */
export class SplitOriginBindingsImpl extends implementing(appModules.Bindings) implements IBindings {
  private readonly value = testEnv({ WEBSITE_DOMAIN: "jive.test", API_DOMAIN: "api.jive.test" });

  *env(): EffectGen<WorkerEnv, never> {
    return this.value;
  }
}
