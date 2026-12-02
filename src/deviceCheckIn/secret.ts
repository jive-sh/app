/**
 * Whether `text` is a device secret: 32 bytes in base64url, as the server asks for.
 */
export const isDeviceSecret = (text: string | null | undefined): text is string => typeof text === "string" && /^[A-Za-z0-9_-]{43}$/.test(text);

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

/** 32 bytes as base64url without padding. */
export function secretOfBytes(bytes: ReadonlyArray<number>): string {
  if (bytes.length !== 32) throw new Error(`a device secret is 32 bytes, not ${bytes.length}`);
  let bits = 0;
  let held = 0;
  let text = "";
  for (const byte of bytes) {
    held = (held << 8) | byte;
    bits += 8;
    while (bits >= 6) {
      bits -= 6;
      text += ALPHABET[(held >> bits) & 63];
      held &= (1 << bits) - 1;
    }
  }
  return bits === 0 ? text : text + ALPHABET[(held << (6 - bits)) & 63];
}

/**
 * 32 random bytes out of random UUIDs (version 4). Two of a UUID's 32 hex digits are fixed or partly fixed (the version
 * and the variant), so they are left out, and three UUIDs hold 90 random digits, more than the 64 needed.
 */
export function bytesOfUuids(randomUuid: () => string): ReadonlyArray<number> {
  const digits = [randomUuid(), randomUuid(), randomUuid()].map((uuid) => {
    const hex = uuid.replaceAll("-", "").toLowerCase();
    if (!/^[0-9a-f]{12}4[0-9a-f]{3}[89ab][0-9a-f]{15}$/.test(hex)) throw new Error("that is not a random UUID");
    return hex.slice(0, 12) + hex.slice(13, 16) + hex.slice(17);
  }).join("");
  return Array.from({ length: 32 }, (_, index) => Number.parseInt(digits.slice(index * 2, index * 2 + 2), 16));
}
