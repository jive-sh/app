import { Option } from "effect";

/**
 * How far a page must scroll for a field to be above the keyboard, with room under it; negative when the field is above
 * the top of what is visible, and 0 when it can be read already. All in the window's coordinates.
 */
export function revealBy(input: {
  readonly field: { readonly top: number; readonly bottom: number };
  readonly visible: { readonly top: number; readonly bottom: number };
  readonly room: number;
}): number {
  const { field, visible, room } = input;
  if (field.bottom + room > visible.bottom) return Math.min(field.bottom + room - visible.bottom, Math.max(0, field.top - visible.top));
  return field.top < visible.top ? field.top - visible.top : 0;
}

/** How much of the app the keyboard covers: nothing while it is closed, or where the system already made the app shorter. */
export const coveredBy = ({ appBottom, maybeKeyboardTop }: { readonly appBottom: number; readonly maybeKeyboardTop: Option.Option<number> }): number =>
  Option.match(maybeKeyboardTop, { onNone: () => 0, onSome: (keyboardTop) => Math.max(0, appBottom - keyboardTop) });
