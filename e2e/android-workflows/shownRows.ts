import { Array as Arr, Option, pipe, Schema } from "effect";
import type { Bounds, DrawnRow } from "../support/rowText";

/** Reads a list's rows, and the texts inside each, out of what `uiautomator dump` writes of the screen. */

const NAMED_ENTITIES = new Map([
  ["&amp;", "&"],
  ["&lt;", "<"],
  ["&gt;", ">"],
  ["&quot;", '"'],
  ["&apos;", "'"],
]);
const readText = (written: string): string =>
  written.replace(/&\w+;/g, (entity) => Option.getOrElse(Option.fromUndefinedOr(NAMED_ENTITIES.get(entity)), () => entity));

/** One attribute of an element, empty when it has none. */
const attributeOf = (element: string, name: string): string =>
  pipe(
    Option.fromNullOr(new RegExp(` ${name}="([^"]*)"`).exec(element)),
    Option.flatMap((found) => Arr.get(found, 1)),
    Option.match({ onNone: () => "", onSome: readText }),
  );

const readEdges = Schema.decodeUnknownOption(Schema.Tuple([Schema.Number, Schema.Number, Schema.Number, Schema.Number]));
/** Where an element is on the screen, none for one that Android gives no size there. */
const boundsOf = (element: string): Option.Option<Bounds> =>
  pipe(
    readEdges(Array.from(attributeOf(element, "bounds").matchAll(/-?\d+/g), ([digits]) => Number(digits))),
    Option.map(([left, top, right, bottom]) => ({ left, top, right, bottom })),
    Option.filter(({ left, top, right, bottom }) => right > left && bottom > top),
  );

/** The tags of the first element that `isWanted` picks and of everything in it, from its own tag on. */
function tagsAt(tags: ReadonlyArray<string>, isWanted: (tag: string) => boolean): ReadonlyArray<string> {
  const inside = tags.slice(Option.getOrElse(Arr.findFirstIndex(tags, isWanted), () => tags.length));
  let depth = 0;
  const end = inside.findIndex((tag) => {
    if (tag === "</node>") depth--;
    else if (!tag.endsWith("/>")) depth++;
    return depth === 0;
  });
  return inside.slice(0, end + 1);
}

/**
 * The rows with these labels that are on the page, each with every text in it. A label may go on after a comma. Only the
 * page that scrolls is read, because a tab above it can have a row's name.
 */
export function shownRows(xml: string, labels: ReadonlyArray<string>): ReadonlyArray<DrawnRow> {
  const tags = Array.from(xml.matchAll(/<node [^>]*>|<\/node>/g), ([tag]) => tag);
  const page = tagsAt(tags, (tag) => attributeOf(tag, "class") === "android.widget.ScrollView");
  return Arr.getSomes(
    labels.map((name) => {
      const elements = tagsAt(page, (tag) => {
        const label = attributeOf(tag, "content-desc");
        return label === name || label.startsWith(name + ", ");
      });
      return Option.map(Option.flatMap(Arr.head(elements), boundsOf), (bounds) => ({
        name,
        bounds,
        texts: elements.flatMap((element) => {
          const text = attributeOf(element, "text");
          return text === "" ? [] : [{ text, maybeBounds: boundsOf(element) }];
        }),
      }));
    }),
  );
}
