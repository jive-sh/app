import { Option } from "effect";
import { bytesToBase64Url } from "../passkeyProvider/bytes";

/** The stored text when it is a device secret, 32 bytes in base64url, as the server asks for. None for any other. */
export const getDeviceSecret: (maybeStored: Option.Option<string>) => Option.Option<string> = Option.filter((text) => /^[A-Za-z0-9_-]{43}$/.test(text));

/** 32 bytes as base64url without padding. */
export function secretOfBytes(bytes: ReadonlyArray<number>): string {
  if (bytes.length !== 32) throw new Error(`a device secret is 32 bytes, not ${bytes.length}`);
  return bytesToBase64Url(Uint8Array.from(bytes));
}

/**
 * 32 random bytes out of random UUIDs (version 4). Two of a UUID's 32 hex digits are fixed or partly fixed (the version
 * and the variant), so they are left out, and three UUIDs hold 90 random digits, more than the 64 needed.
 */
export function bytesOfUuids(randomUuid: () => string): ReadonlyArray<number> {
  const digits = [randomUuid(), randomUuid(), randomUuid()]
    .map((uuid) => {
      const hex = uuid.replaceAll("-", "").toLowerCase();
      if (!/^[0-9a-f]{12}4[0-9a-f]{3}[89ab][0-9a-f]{15}$/.test(hex)) throw new Error("that is not a random UUID");
      return hex.slice(0, 12) + hex.slice(13, 16) + hex.slice(17);
    })
    .join("");
  return Array.from({ length: 32 }, (_, index) => Number.parseInt(digits.slice(index * 2, index * 2 + 2), 16));
}
