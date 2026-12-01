/**
 * How much of its strip each tab takes. Two flat tabs share it equally; otherwise a longer name gets more, as ozy-app's
 * tabs do; four have no room to spare on a small phone, so theirs is by length almost alone. The share comes from the
 * name's length, never from a measurement, so bold and plain take the same room and nothing is measured again when a
 * name changes.
 */
export function tabShare({ label, tabs, style }: { readonly label: string; readonly tabs: number; readonly style: "flat" | "boxed" }): number {
  return tabs === 1 || (style === "flat" && tabs === 2) ? 1 : label.length + (tabs > 3 ? 1 : tabs > 2 ? 4 : 24);
}
