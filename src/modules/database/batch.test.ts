import { describe, expect, it } from "bun:test";
import { Effect, Option } from "effect";
import { Query } from "effect-qb";
import { effunct } from "effective-modules";
import { appModules } from "../index";
import { runModules } from "../../testing/harness";
import { Accounts } from "./schema";

/**
 * The atomicity `Database.batch` claims. D1 runs a batch inside an implicit transaction, and the local SQLite
 * adapter wraps one in a real transaction for the same reason, so this asserts the guarantee both have to
 * keep. Without it, a registration that fails part-way would leave an account nobody can sign into under a
 * username nobody can reuse.
 */
describe("Database.batch", () => {
  it("rolls back every statement when one of them fails", async () => {
    const outcome = await runModules(function* () {
      const database = yield* appModules.Database;
      const accounts = yield* appModules.Accounts;

      const row = {
        account_id: crypto.randomUUID(),
        username: "alex",
        created_at: new Date().toISOString(),
      };
      // The same row twice: the second insert collides on the primary key, part-way through the batch.
      const result = yield* Effect.result(effunct(function* () {
        yield* database.batch([Query.insert(Accounts, row), Query.insert(Accounts, row)]);
      })());

      return { result, found: yield* accounts.byUsername("alex") };
    });

    expect(outcome.result._tag).toBe("Failure");
    expect(Option.isNone(outcome.found)).toBe(true);
  });

  it("applies every statement when all of them succeed", async () => {
    const found = await runModules(function* () {
      const database = yield* appModules.Database;
      const accounts = yield* appModules.Accounts;
      const now = new Date().toISOString();

      yield* database.batch([
        Query.insert(Accounts, { account_id: crypto.randomUUID(), username: "alex", created_at: now }),
        Query.insert(Accounts, { account_id: crypto.randomUUID(), username: "sam", created_at: now }),
      ]);
      return { alex: yield* accounts.byUsername("alex"), sam: yield* accounts.byUsername("sam") };
    });

    expect(Option.isSome(found.alex)).toBe(true);
    expect(Option.isSome(found.sam)).toBe(true);
  });
});
