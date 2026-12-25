/**
 * Byte and Base64 / Base64URL helpers with zero Node-only dependencies so they work identically across React Native
 * (Hermes), web browsers, and Bun unit tests.
 */

const STANDARD_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const URL_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

const DECODE_TABLE = new Int16Array(128).fill(-1);
for (let i = 0; i < STANDARD_ALPHABET.length; i++) {
  DECODE_TABLE[STANDARD_ALPHABET.charCodeAt(i)] = i;
}
DECODE_TABLE["-".charCodeAt(0)] = 62;
DECODE_TABLE["_".charCodeAt(0)] = 63;

function encodeBase64(bytes: Uint8Array, alphabet: string, pad: boolean): string {
  let out = "";
  let i = 0;
  for (; i + 2 < bytes.length; i += 3) {
    const triple = (bytes[i]! << 16) | (bytes[i + 1]! << 8) | bytes[i + 2]!;
    out += alphabet[(triple >> 18) & 0x3f]!
      + alphabet[(triple >> 12) & 0x3f]!
      + alphabet[(triple >> 6) & 0x3f]!
      + alphabet[triple & 0x3f]!;
  }
  const remaining = bytes.length - i;
  if (remaining === 1) {
    const value = bytes[i]!;
    out += alphabet[(value >> 2) & 0x3f]! + alphabet[(value << 4) & 0x3f]!;
    if (pad) out += "==";
  } else if (remaining === 2) {
    const value = (bytes[i]! << 8) | bytes[i + 1]!;
    out += alphabet[(value >> 10) & 0x3f]! + alphabet[(value >> 4) & 0x3f]! + alphabet[(value << 2) & 0x3f]!;
    if (pad) out += "=";
  }
  return out;
}

export function bytesToBase64(bytes: Uint8Array): string {
  return encodeBase64(bytes, STANDARD_ALPHABET, true);
}

export function bytesToBase64Url(bytes: Uint8Array): string {
  return encodeBase64(bytes, URL_ALPHABET, false);
}

/** Decodes either standard Base64 or Base64URL (with or without `=` padding). */
export function decodeBase64Any(input: string): Uint8Array {
  const trimmed = input.replace(/\s+/g, "").replace(/=+$/, "");
  if (trimmed.length === 0) return new Uint8Array(0);
  if (trimmed.length % 4 === 1) {
    throw new Error("Invalid base64 string length");
  }
  const outLength = Math.floor((trimmed.length * 3) / 4);
  const out = new Uint8Array(outLength);
  let outIndex = 0;
  let i = 0;
  const readChar = (index: number): number => {
    const code = trimmed.charCodeAt(index);
    const val = code < 128 ? DECODE_TABLE[code]! : -1;
    if (val < 0) throw new Error(`Invalid base64 character at index ${index}`);
    return val;
  };
  for (; i + 3 < trimmed.length; i += 4) {
    const c0 = readChar(i);
    const c1 = readChar(i + 1);
    const c2 = readChar(i + 2);
    const c3 = readChar(i + 3);
    out[outIndex++] = (c0 << 2) | (c1 >> 4);
    out[outIndex++] = ((c1 & 0x0f) << 4) | (c2 >> 2);
    out[outIndex++] = ((c2 & 0x03) << 6) | c3;
  }
  const rem = trimmed.length - i;
  if (rem === 2) {
    const c0 = readChar(i);
    const c1 = readChar(i + 1);
    out[outIndex++] = (c0 << 2) | (c1 >> 4);
  } else if (rem === 3) {
    const c0 = readChar(i);
    const c1 = readChar(i + 1);
    const c2 = readChar(i + 2);
    out[outIndex++] = (c0 << 2) | (c1 >> 4);
    out[outIndex++] = ((c1 & 0x0f) << 4) | (c2 >> 2);
  }
  return out;
}

export const base64ToBytes = decodeBase64Any;
export const base64UrlToBytes = decodeBase64Any;

export function utf8ToBytes(value: string): Uint8Array {
  return new TextEncoder().encode(value);
}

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

export function equalBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}
