import { describe, expect, test } from "bun:test";
import { Option } from "effect";
import { bytesOfUuids, getDeviceSecret, secretOfBytes } from "./secret";

describe("a device secret", () => {
  test("is the 32 bytes in base64url, as Buffer writes them", () => {
    for (let round = 0; round < 200; round++) {
      const bytes = [...crypto.getRandomValues(new Uint8Array(32))];
      const secret = secretOfBytes(bytes);
      expect(secret).toBe(Buffer.from(bytes).toString("base64url"));
      expect(getDeviceSecret(Option.some(secret))).toEqual(Option.some(secret));
    }
  });

  test.each([{ length: 31 }, { length: 33 }, { length: 0 }])("is never made of $length bytes", ({ length }) => {
    expect(() => secretOfBytes(Array.from({ length }, () => 1))).toThrow();
  });

  test("takes only the random digits of three UUIDs", () => {
    const uuids = ["00112233-4455-4667-8899-aabbccddeeff", "ffeeddcc-bbaa-4998-b877-665544332211", "01234567-89ab-4cde-af01-23456789abcd"];
    const digits = uuids
      .map((uuid) => uuid.replaceAll("-", ""))
      .map((hex) => hex.slice(0, 12) + hex.slice(13, 16) + hex.slice(17))
      .join("");
    const left = [...uuids];
    expect(Buffer.from(bytesOfUuids(() => left.splice(0, 1).join())).toString("hex")).toBe(digits.slice(0, 64));
    expect(left).toEqual([]);
  });

  test("is different every time", () => {
    expect(new Set(Array.from({ length: 500 }, () => secretOfBytes(bytesOfUuids(() => crypto.randomUUID())))).size).toBe(500);
  });

  test("is never made of a UUID that isn't random", () => {
    expect(() => bytesOfUuids(() => "00112233-4455-1667-8899-aabbccddeeff")).toThrow();
    expect(() => bytesOfUuids(() => "")).toThrow();
  });

  test.each([{ text: "" }, { text: "short" }, { text: "a".repeat(42) + "=" }])("$text is not one", ({ text }) => {
    expect(getDeviceSecret(Option.some(text))).toEqual(Option.none());
  });

  test("isn't there before one is made", () => {
    expect(getDeviceSecret(Option.none())).toEqual(Option.none());
  });
});
