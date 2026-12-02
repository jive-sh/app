export type TextPart = { readonly text: string; readonly href?: string };

/** Splits explicit HTTP and HTTPS addresses from plain text. The input never becomes markup. */
export function feedbackText(value: string): ReadonlyArray<TextPart> {
  const parts: TextPart[] = [];
  let after = 0;
  for (const match of value.matchAll(/\bhttps?:\/\/[^\s<>"'`]+/gi)) {
    const start = match.index;
    const text = match[0].replace(/[.,!?;]+$/g, "");
    let address: URL;
    try {
      address = new URL(text);
    } catch {
      continue;
    }
    if (address.username !== "" || address.password !== "") continue;
    if (start > after) parts.push({ text: value.slice(after, start) });
    parts.push({ text, href: address.href });
    after = start + text.length;
  }
  if (after < value.length) parts.push({ text: value.slice(after) });
  return parts;
}
