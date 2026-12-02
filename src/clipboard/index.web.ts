import type { TextClipboard } from "./interface";

export const clipboard: TextClipboard = { write: (text) => navigator.clipboard.writeText(text) };
