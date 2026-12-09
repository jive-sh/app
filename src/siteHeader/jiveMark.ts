/**
 * Jive's mark: the letters j and i, joined over their tops by one line of a workflow that runs from a decision
 * diamond (the j's dot) to an end state, a ring around a dot (the i's dot). It is drawn in one colour, so it reads
 * the same on any background and its meaning never rests on colour. Every shape is open (`fill="none"`) or ink, so the
 * drawing works on a transparent background too.
 *
 * The drawing sits in a 100 × 100 box. `small` is the same drawing with heavier strokes, for 24 px and below, where
 * the regular strokes fade.
 */
export const jiveMarkShapes = ({ ink, small }: { readonly ink: string; readonly small: boolean }) =>
  `<g fill="none" stroke="${ink}" stroke-linecap="round" stroke-linejoin="round">` +
  `<path d="M40 24 H61" stroke-width="${small ? 6 : 4.5}"/>` +
  `<path d="M25 9 L40 24 L25 39 L10 24 Z" stroke-width="${small ? 5 : 4.5}"/>` +
  `<circle cx="76" cy="24" r="15" stroke-width="${small ? 5 : 4.5}"/>` +
  `<circle cx="76" cy="24" r="${small ? 5.5 : 6}" fill="${ink}" stroke="none"/>` +
  `<path d="M25 51 V69 Q25 85 10 85 M76 51 V80" stroke-width="${small ? 10 : 8}"/>` +
  `</g>`;

/** The mark as a standalone SVG document of `size` px, drawn in `ink` on a transparent background. */
export const jiveMarkSvg = ({ ink, small, size }: { readonly ink: string; readonly small: boolean; readonly size: number }) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 100 100">${jiveMarkShapes({ ink, small })}</svg>`;
