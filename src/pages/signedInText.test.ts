import { describe, expect, test } from "bun:test";
import { signedInText } from "./signedInText";

const lastSignedInAt = new Date(2026, 10, 30, 3, 51).getTime();

describe("when and where a machine last signed in", () => {
  test.each([
    { name: "a reported place is named", location: { city: "Toronto", region: "Ontario", countryCode: "CA" }, text: "Signed in 30 Nov 2026, 03:51 · near Toronto, Ontario, CA" },
    { name: "only the parts reported are named", location: { countryCode: "CA" }, text: "Signed in 30 Nov 2026, 03:51 · near CA" },
    { name: "no place reported, none shown", location: undefined, text: "Signed in 30 Nov 2026, 03:51" },
    { name: "a place with no name, none shown", location: {}, text: "Signed in 30 Nov 2026, 03:51" },
    { name: "a place with blank names, none shown", location: { city: "", region: " " }, text: "Signed in 30 Nov 2026, 03:51" },
  ])("$name", ({ location, text }) => {
    expect(signedInText({ lastSignedInAt, location })).toBe(text);
  });
});
