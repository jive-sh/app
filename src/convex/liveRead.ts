import { Data, Option, Result } from "effect";

/**
 * A live query as a component reads it:
 * - `Loading`: no answer has ever arrived;
 * - `Live`: the server's current answer, replaced as it changes;
 * - `Saved`: its last answer, from an earlier launch or connection, until the server answers again;
 * - `Failed`: the server answered with an error, or can't be reached and no answer was saved.
 */
export type LiveRead<T> = Data.TaggedEnum<{
  Loading: {};
  Live: { readonly data: T };
  Saved: { readonly data: T };
  Failed: { readonly error: Error };
}>;
interface LiveReadDefinition extends Data.TaggedEnum.WithGenerics<1> {
  readonly taggedEnum: LiveRead<this["A"]>;
}
export const LiveRead = Data.taggedEnum<LiveReadDefinition>();

export const hasData = <Read extends LiveRead<unknown>>(read: Read): read is Extract<Read, { readonly data: unknown }> =>
  read._tag === "Live" || read._tag === "Saved";

export const dataOf = <T>(read: LiveRead<T>): Option.Option<T> => (hasData(read) ? Option.some(read.data) : Option.none());

/** The same read of what `change` makes of its data. */
export const mapRead = <T, U>(read: LiveRead<T>, change: (data: T) => U): LiveRead<U> => {
  if (read._tag === "Live") return LiveRead.Live({ data: change(read.data) });
  return read._tag === "Saved" ? LiveRead.Saved({ data: change(read.data) }) : read;
};

/** The read with its data decoded. An answer that isn't what this version knows is a failed read. */
export const decodeRead = <T, U>(read: LiveRead<T>, decode: (data: T) => Result.Result<U, Error>): LiveRead<U> => {
  if (!hasData(read)) return read;
  return Result.match(decode(read.data), {
    onFailure: (error): LiveRead<U> => LiveRead.Failed({ error }),
    onSuccess: (data) => mapRead(read, () => data),
  });
};

/** Every read's data once all have some. The first without data stands for them all, and one saved makes the whole saved. */
export const allOf = <T>(reads: ReadonlyArray<LiveRead<T>>): LiveRead<ReadonlyArray<T>> => {
  const data: T[] = [];
  for (const read of reads) {
    if (!hasData(read)) return read;
    data.push(read.data);
  }
  return reads.some(({ _tag }) => _tag === "Saved") ? LiveRead.Saved({ data }) : LiveRead.Live({ data });
};
