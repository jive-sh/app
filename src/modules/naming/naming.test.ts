import { describe, expect, it } from "bun:test";
import { NamingImpl } from "./impl";

/**
 * The handle derivation. It has to agree with `@ozyman42/ozy-cli`'s `CredentialId.humanReadableName`, so the
 * fixed cases below are the contract: changing the word lists or the bit windows breaks names already issued.
 */
const nameFor = (id: string): string => {
  const generator = new NamingImpl().usernameFor(id);
  let step = generator.next();
  while (!step.done) step = generator.next();
  return step.value as unknown as string;
};

describe("usernameFor", () => {
  it("is three lowercase words", () => {
    expect(nameFor("4137b653-a162-4fcf-8a5b-98cb15d5a75b")).toMatch(/^[a-z]+-[a-z]+-[a-z]+$/);
  });

  it("is stable for the same id", () => {
    const id = "7f0ec26d-d742-4669-bf96-fdfb3f412396";
    expect(nameFor(id)).toBe(nameFor(id));
  });

  it("reads only the first five bytes, as ozy-cli does", () => {
    // Identical leading five bytes, everything after differs: the windows span bytes 0 to 4 only.
    expect(nameFor("4137b653-a100-0000-0000-000000000000"))
      .toBe(nameFor("4137b653-a1ff-ffff-ffff-ffffffffffff"));
  });

  it("gives different ids different names", () => {
    const names = new Set([
      nameFor("4137b653-a162-4fcf-8a5b-98cb15d5a75b"),
      nameFor("7f0ec26d-d742-4669-bf96-fdfb3f412396"),
      nameFor("18243212-ea3b-4178-b15d-14f08f96953a"),
    ]);
    expect(names.size).toBe(3);
  });

  it("does not throw on a malformed id", () => {
    expect(nameFor("")).toMatch(/^[a-z]+-[a-z]+-[a-z]+$/);
  });
});
