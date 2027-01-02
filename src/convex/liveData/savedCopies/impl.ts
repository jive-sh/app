import { Effect, Layer, Option, pipe, Schema } from "effect";
import { KeyValueStore } from "effect/persistence/KeyValueStore";
import { valueJson } from "../../valueJson";
import resultShapes from "../resultShapes.json";
import { SavedCopies, type CopyName, type ISavedCopies, type Owner } from "./interface";

const OWNER_KEY = "owner";

const SavedOwner = Schema.fromJsonString(Schema.Struct({ username: Schema.String, createdAt: Schema.Number }));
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

const ignoringFailure = <A, E>(effect: Effect.Effect<A, E>) => Effect.asVoid(Effect.option(effect));

class SavedCopiesImpl implements ISavedCopies {
  private maybeOwner: Option.Option<Owner> = Option.none();

  constructor(private readonly store: KeyValueStore) {}

  *getSavedOwner() {
    return yield* this.decoded(OWNER_KEY, SavedOwner);
  }

  *open(owner: Owner) {
    const maybeSaved = yield* this.getSavedOwner();
    if (!Option.exists(maybeSaved, ({ username, createdAt }) => username === owner.username && createdAt === owner.createdAt)) {
      yield* ignoringFailure(this.store.clear);
      const saved = Schema.encodeSync(SavedOwner)({ username: owner.username, createdAt: owner.createdAt });
      yield* ignoringFailure(this.store.set(OWNER_KEY, saved));
    }
    this.maybeOwner = Option.some(owner);
  }

  *get(name: CopyName) {
    if (Option.isNone(this.maybeOwner)) return Option.none();
    const maybeShape = getResultShape(name.query);
    const maybeCopy = pipe(
      yield* this.decoded(keyOf(this.maybeOwner.value, name), SavedCopy),
      Option.filter(({ shape }) => Option.contains(maybeShape, shape)),
      Option.map(({ value, maybeSavedAt }) => ({ value: valueJson.read(value), maybeSavedAt })),
    );
    if (Option.isNone(maybeCopy)) yield* this.remove(name);
    return maybeCopy;
  }

  *save(name: CopyName, { value, savedAt }: { readonly value: unknown; readonly savedAt: number }) {
    const maybeShape = getResultShape(name.query);
    if (Option.isNone(this.maybeOwner) || Option.isNone(maybeShape)) return;
    const saved = JSON.stringify({ shape: maybeShape.value, value: valueJson.write(value), savedAt });
    // An older copy must not outlive a newer one that didn't fit.
    yield* pipe(
      this.store.set(keyOf(this.maybeOwner.value, name), saved),
      Effect.catchTag("KeyValueStoreError", () => Effect.gen(() => this.remove(name))),
    );
  }

  *remove(name: CopyName) {
    if (Option.isSome(this.maybeOwner)) yield* ignoringFailure(this.store.remove(keyOf(this.maybeOwner.value, name)));
  }

  *getSavedServers() {
    if (Option.isNone(this.maybeOwner)) return [];
    const folder = ownerKey(this.maybeOwner.value);
    const keys = yield* pipe(Effect.option(this.store.keys), Effect.map(Option.getOrElse(() => [])));
    // A key's first part under its account names the server.
    return [...new Set(keys.filter((key) => key.startsWith(folder)).map((key) => partOf(key.slice(folder.length).replace(/\/.*$/s, ""))))];
  }

  *removeServer(server: string) {
    if (Option.isSome(this.maybeOwner)) yield* ignoringFailure(this.store.clearPrefix(serverKey(this.maybeOwner.value, server)));
  }

  *close() {
    this.maybeOwner = Option.none();
    yield* ignoringFailure(this.store.clear);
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
