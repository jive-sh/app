import { Option, pipe } from "effect";

/**
 * Byte and Base64 / Base64URL helpers with zero Node-only dependencies so they work identically across React Native
 * (Hermes), web browsers, and Bun unit tests.
 */

const STANDARD_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const URL_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

/** What each character of either alphabet stands for. */
const VALUES = new Map([...STANDARD_ALPHABET, ...URL_ALPHABET].map((character, index) => [character, index % 64] as const));

/** Writes each six bits as one character of `alphabet`, the last ones filled up with zeros. */
function encodeBase64(bytes: Uint8Array, alphabet: string): string {
  let text = "";
  let held = 0;
  let bits = 0;
  for (const byte of bytes) {
    held = (held << 8) | byte;
    bits += 8;
    while (bits >= 6) {
      bits -= 6;
      text += alphabet.charAt(held >> bits);
      held &= (1 << bits) - 1;
    }
  }
  return bits === 0 ? text : text + alphabet.charAt(held << (6 - bits));
}

export function bytesToBase64(bytes: Uint8Array): string {
  const text = encodeBase64(bytes, STANDARD_ALPHABET);
  return text.padEnd(Math.ceil(text.length / 4) * 4, "=");
}

export function bytesToBase64Url(bytes: Uint8Array): string {
  return encodeBase64(bytes, URL_ALPHABET);
}

/** Decodes either standard Base64 or Base64URL (with or without `=` padding). */
export function decodeBase64Any(input: string): Uint8Array {
  const trimmed = input.replace(/\s+/g, "").replace(/=+$/, "");
  if (trimmed.length % 4 === 1) throw new Error("Invalid base64 string length");
  const bytes: Array<number> = [];
  let held = 0;
  let bits = 0;
  for (const [index, character] of trimmed.split("").entries()) {
    const value = pipe(
      Option.fromUndefinedOr(VALUES.get(character)),
      Option.getOrThrowWith(() => new Error(`Invalid base64 character at index ${index}`)),
    );
    held = (held << 6) | value;
    bits += 6;
    if (bits < 8) continue;
    bits -= 8;
    bytes.push(held >> bits);
    held &= (1 << bits) - 1;
  }
  return Uint8Array.from(bytes);
}

export const base64ToBytes = decodeBase64Any;
export const base64UrlToBytes = decodeBase64Any;

export function utf8ToBytes(value: string): Uint8Array {
  return new TextEncoder().encode(value);
}

/** The byte at `index`, which throws past the end. */
export const byteAt = (bytes: Uint8Array, index: number): number => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint8(index);

export function concatBytes(parts: ReadonlyArray<Uint8Array>): Uint8Array {
  let length = 0;
  for (const part of parts) length += part.length;
  const out = new Uint8Array(length);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

export const equalBytes = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((byte, index) => byte === byteAt(b, index));
