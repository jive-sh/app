import { Option } from "effect";

/** Whether each row of a list holds its own text, from where the website or Android drew them. */

export interface Bounds {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

export interface DrawnRow {
  readonly name: string;
  readonly bounds: Bounds;
  /** Every text in the row, none for the bounds of one that isn't drawn inside it at all. */
  readonly texts: ReadonlyArray<{ readonly text: string; readonly maybeBounds: Option.Option<Bounds> }>;
}

const areOver = (one: Bounds, other: Bounds): boolean =>
  Math.min(one.right, other.right) - Math.max(one.left, other.left) > 1 && Math.min(one.bottom, other.bottom) - Math.max(one.top, other.top) > 1;

const pairs = <A>(all: ReadonlyArray<A>): ReadonlyArray<{ readonly one: A; readonly other: A }> =>
  all.flatMap((one, index) => all.slice(index + 1).map((other) => ({ one, other })));

/**
 * What is wrong with a list, in words: a text that isn't at least `margin` inside its own row, two texts over each other,
 * two rows over each other. Android cuts the bounds it reports for a text at the edges of the row around it, so there a
 * text that runs out of its row is seen touching its edge. Rows that hold their text and aren't over each other leave no
 * text over another row.
 */
export function rowTextProblems({ rows, margin }: { readonly rows: ReadonlyArray<DrawnRow>; readonly margin: number }): ReadonlyArray<string> {
  const isInside = (row: Bounds, text: Bounds): boolean =>
    text.left - row.left >= margin && text.top - row.top >= margin && row.right - text.right >= margin && row.bottom - text.bottom >= margin;
  return [
    ...rows.flatMap(({ name, bounds, texts }) => [
      ...(texts.length === 0 ? [`"${name}" shows no text`] : []),
      ...texts
        .filter(({ maybeBounds }) => !Option.exists(maybeBounds, (text) => isInside(bounds, text)))
        .map(({ text }) => `"${text}" leaves its row, "${name}"`),
      ...pairs(texts)
        .filter(({ one, other }) => Option.exists(Option.all([one.maybeBounds, other.maybeBounds]), ([first, second]) => areOver(first, second)))
        .map(({ one, other }) => `"${one.text}" and "${other.text}" are over each other in "${name}"`),
    ]),
    ...pairs(rows)
      .filter(({ one, other }) => areOver(one.bounds, other.bounds))
      .map(({ one, other }) => `The rows "${one.name}" and "${other.name}" are over each other`),
  ];
}
