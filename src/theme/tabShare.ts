/**
 * How much of its strip each tab takes. Two flat tabs share it equally; otherwise a longer name gets more, as ozy-app's
 * tabs do; four have no room to spare on a small phone, so theirs is by length almost alone. The share comes from the
 * name's length, never from a measurement, so bold and plain take the same room and nothing is measured again when a
 * name changes.
 */
export function tabShare({ label, tabs, style }: { readonly label: string; readonly tabs: number; readonly style: "flat" | "boxed" }): number {
  return tabs === 1 || (style === "flat" && tabs === 2) ? 1 : label.length + (tabs > 3 ? 1 : tabs > 2 ? 4 : 24);
}

/** What a boxed strip on a 360-wide phone holds at the usual size, in the widest face a theme has (monospace, 7.8 px a letter). */
const LETTERS_THAT_FIT = 40;

/** The size of a compact strip's names: a little smaller once there are too many letters for a small phone. */
export const compactFontSize = (labels: ReadonlyArray<string>): number => (labels.join("").length > LETTERS_THAT_FIT ? 12 : 13);
