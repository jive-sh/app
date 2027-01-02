import { Effect, Layer, Option, pipe, Result, Schema } from "effect";
import { KeyValueStore, type KeyValueStoreError } from "effect/persistence/KeyValueStore";
import { valueJson } from "../../valueJson";
import resultShapes from "../resultShapes.json";
import { SavedCopies, type CopyName, type ISavedCopies, type Owner } from "./interface";

const OWNER_KEY = "owner";

/** `owed` lists the folders of copies that couldn't be deleted, when there are any. */
const SavedOwner = Schema.fromJsonString(
  pipe(
    Schema.Struct({ username: Schema.String, createdAt: Schema.Number, maybeOwed: Schema.OptionFromOptionalKey(Schema.Array(Schema.String)) }),
    Schema.encodeKeys({ maybeOwed: "owed" }),
  ),
);
/** `shape` is the query's result type when the copy was saved (`resultShapes.json`). Copies saved before 0.92.7 have no time. */
const SavedCopy = Schema.fromJsonString(
  pipe(
    Schema.Struct({ shape: Schema.String, value: Schema.Unknown, maybeSavedAt: Schema.OptionFromOptionalKey(Schema.Number) }),
    Schema.encodeKeys({ maybeSavedAt: "savedAt" }),
  ),
);

/** None for a query this version doesn't know, whose copies are neither saved nor read. */
const shapes = new Map<string, string>(Object.entries(resultShapes));
const getResultShape = (query: string) => Option.fromUndefinedOr(shapes.get(query));

/** A part of a key as a file name. `encodeURIComponent` never writes "=", so two parts never share a name. */
const segment = (part: string) => encodeURIComponent(part).replaceAll("%", "=");
const partOf = (name: string) => decodeURIComponent(name.replaceAll("=", "%"));

const ownerKey = (owner: Owner) => `${segment(`${owner.createdAt} ${owner.username}`)}/`;
const serverKey = (owner: Owner, server: string) => `${ownerKey(owner)}${segment(server)}/`;

/** The session token is an argument of many queries and never part of a key. */
function keyOf(owner: Owner, { server, query, args }: CopyName): string {
  const { sessionToken: _, ...named } = args;
  return `${serverKey(owner, server)}${segment(query)}/${segment(JSON.stringify(valueJson.write(named)))}`;
}

/** How often a deletion is tried at once. Every call here is synchronous, so nothing waits in between. */
const DELETION_TRIES = 3;

/** Whether the store has deleted it, after a few tries. */
const isDeleted = Effect.fn(function* (deletion: Effect.Effect<void, KeyValueStoreError>) {
  for (let tries = 1; tries <= DELETION_TRIES; tries++) {
    if (Result.isSuccess(yield* Effect.result(deletion))) return true;
  }
  return false;
});

class SavedCopiesImpl implements ISavedCopies {
  private maybeOwner: Option.Option<Owner> = Option.none();
  /** The folders still to be deleted. Nothing is read from them or saved in them until they are gone. */
  private owed: ReadonlyArray<string> = [];

  constructor(private readonly store: KeyValueStore) {}

  *getSavedOwner() {
    return Option.map(yield* this.decoded(OWNER_KEY, SavedOwner), ({ username, createdAt }) => ({ username, createdAt }));
  }

  *open(owner: Owner) {
    const maybeSaved = yield* this.decoded(OWNER_KEY, SavedOwner);
    const owed = [
      ...this.owed,
      ...pipe(
        maybeSaved,
        Option.flatMap(({ maybeOwed }) => maybeOwed),
        Option.getOrElse(() => []),
      ),
    ];
    this.maybeOwner = Option.some(owner);
    if (Option.exists(maybeSaved, ({ username, createdAt }) => username === owner.username && createdAt === owner.createdAt)) {
      if (owed.length > 0) yield* this.deleteFolders(owner, owed);
      return;
    }
    const isCleared = yield* isDeleted(this.store.clear);
    yield* this.deleteFolders(owner, isCleared ? [] : [...owed, ...Option.toArray(Option.map(maybeSaved, ownerKey))]);
  }

  *get(name: CopyName) {
    if (Option.isNone(this.maybeOwner)) return Option.none();
    const key = keyOf(this.maybeOwner.value, name);
    const maybeShape = getResultShape(name.query);
    const maybeCopy = pipe(
      yield* this.decoded(key, SavedCopy),
      Option.filter(({ shape }) => Option.contains(maybeShape, shape) && !this.isOwed(key)),
      Option.map(({ value, maybeSavedAt }) => ({ value: valueJson.read(value), maybeSavedAt })),
    );
    if (Option.isNone(maybeCopy)) yield* this.remove(name);
    return maybeCopy;
  }

  *save(name: CopyName, { value, savedAt }: { readonly value: unknown; readonly savedAt: number }) {
    const maybeShape = getResultShape(name.query);
    if (Option.isNone(this.maybeOwner) || Option.isNone(maybeShape)) return;
    const key = keyOf(this.maybeOwner.value, name);
    if (this.isOwed(key)) return;
    const saved = JSON.stringify({ shape: maybeShape.value, value: valueJson.write(value), savedAt });
    // An older copy must not outlive a newer one that didn't fit.
    yield* pipe(
      this.store.set(key, saved),
      Effect.catchTag("KeyValueStoreError", () => Effect.gen(() => this.remove(name))),
    );
  }

  *remove(name: CopyName) {
    if (Option.isSome(this.maybeOwner)) yield* isDeleted(this.store.remove(keyOf(this.maybeOwner.value, name)));
  }

  *getSavedServers() {
    if (Option.isNone(this.maybeOwner)) return [];
    const folder = ownerKey(this.maybeOwner.value);
    const keys = yield* pipe(Effect.option(this.store.keys), Effect.map(Option.getOrElse(() => [])));
    // A key's first part under its account names the server.
    return [...new Set(keys.filter((key) => key.startsWith(folder)).map((key) => partOf(key.slice(folder.length).replace(/\/.*$/s, ""))))];
  }

  *removeServer(server: string) {
    if (Option.isNone(this.maybeOwner)) return;
    const folder = serverKey(this.maybeOwner.value, server);
    if (this.owed.length === 0 && (yield* isDeleted(this.store.clearPrefix(folder)))) return;
    yield* this.deleteFolders(this.maybeOwner.value, [...this.owed, folder]);
  }

  *close() {
    this.maybeOwner = Option.none();
    const isCleared = yield* isDeleted(this.store.clear);
    if (isCleared) this.owed = [];
    return isCleared;
  }

  private isOwed(key: string) {
    return this.owed.some((folder) => key.startsWith(folder));
  }

  /** Deletes these folders and saves whose copies are here, with the folders still left for the next launch to delete first. */
  private *deleteFolders({ username, createdAt }: Owner, folders: ReadonlyArray<string>) {
    const left: Array<string> = [];
    for (const folder of new Set(folders)) {
      if (!(yield* isDeleted(this.store.clearPrefix(folder)))) left.push(folder);
    }
    this.owed = left;
    const maybeOwed = left.length === 0 ? Option.none() : Option.some(left);
    // Without this record the next launch shows no copies, or finds out what to delete from what the servers answer.
    yield* Effect.option(this.store.set(OWNER_KEY, Schema.encodeSync(SavedOwner)({ username, createdAt, maybeOwed })));
  }

  private decoded<A>(key: string, schema: Schema.ConstraintCodec<A, string>) {
    return pipe(
      Effect.option(this.store.get(key)),
      Effect.map(Option.flatMap(Option.fromUndefinedOr)),
      Effect.map(Option.flatMap(Schema.decodeUnknownOption(schema))),
    );
  }
}

export const SavedCopiesLive = Layer.effect(
  SavedCopies,
  Effect.gen(function* () {
    return new SavedCopiesImpl(yield* KeyValueStore);
  }),
);
