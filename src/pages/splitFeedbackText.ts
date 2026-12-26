import { Option, pipe } from "effect";

export interface TextPart {
  readonly text: string;
  /** Where the part links to, none for plain text. */
  readonly maybeHref: Option.Option<string>;
}
const plain = (text: string): TextPart => ({ text, maybeHref: Option.none() });

/** The address a text spells, none for a malformed one or one that carries credentials. */
const getAddress = (text: string): Option.Option<string> =>
  pipe(
    Option.liftThrowable((address: string) => new URL(address))(text),
    Option.filter(({ username, password }) => username === "" && password === ""),
    Option.map(({ href }) => href),
  );

/** Splits explicit HTTP and HTTPS addresses from plain text. The input never becomes markup. */
export function feedbackText(value: string): ReadonlyArray<TextPart> {
  const parts: Array<TextPart> = [];
  let after = 0;
  for (const match of value.matchAll(/\bhttps?:\/\/[^\s<>"'`]+/gi)) {
    const start = match.index;
    const text = match[0].replace(/[.,!?;]+$/g, "");
    const maybeHref = getAddress(text);
    if (Option.isNone(maybeHref)) continue;
    if (start > after) parts.push(plain(value.slice(after, start)));
    parts.push({ text, maybeHref });
    after = start + text.length;
  }
  if (after < value.length) parts.push(plain(value.slice(after)));
  return parts;
}
