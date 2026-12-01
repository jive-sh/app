import { describe, expect, test } from "bun:test";
import { bytesOfUuids, isDeviceSecret, secretOfBytes } from "./secret";

describe("a device secret", () => {
  test("is the 32 bytes in base64url, as Buffer writes them", () => {
    for (let round = 0; round < 200; round++) {
      const bytes = [...crypto.getRandomValues(new Uint8Array(32))];
      expect(secretOfBytes(bytes)).toBe(Buffer.from(bytes).toString("base64url"));
      expect(isDeviceSecret(secretOfBytes(bytes))).toBe(true);
    }
  });

  test.each([{ length: 31 }, { length: 33 }, { length: 0 }])("is never made of $length bytes", ({ length }) => {
    expect(() => secretOfBytes(Array.from({ length }, () => 1))).toThrow();
  });

  test("takes only the random digits of three UUIDs", () => {
    const uuids = ["00112233-4455-4667-8899-aabbccddeeff", "ffeeddcc-bbaa-4998-b877-665544332211", "01234567-89ab-4cde-af01-23456789abcd"];
    let next = 0;
    const digits = uuids.map((uuid) => uuid.replaceAll("-", "")).map((hex) => hex.slice(0, 12) + hex.slice(13, 16) + hex.slice(17)).join("");
    expect(Buffer.from(bytesOfUuids(() => uuids[next++]!)).toString("hex")).toBe(digits.slice(0, 64));
    expect(next).toBe(3);
  });

  test("is different every time", () => {
    expect(new Set(Array.from({ length: 500 }, () => secretOfBytes(bytesOfUuids(() => crypto.randomUUID())))).size).toBe(500);
  });

  test("is never made of a UUID that isn't random", () => {
    expect(() => bytesOfUuids(() => "00112233-4455-1667-8899-aabbccddeeff")).toThrow();
    expect(() => bytesOfUuids(() => "")).toThrow();
  });

  test.each([{ text: null }, { text: undefined }, { text: "" }, { text: "short" }, { text: "a".repeat(42) + "=" }])("$text is not one", ({ text }) => {
    expect(isDeviceSecret(text)).toBe(false);
  });
});
