import { implementing, type EffectGen } from "effective-modules";
import friendlyWords from "friendly-words";
import { appModules } from "../index";
import type { INaming } from "./interface";

/**
 * Three words — adjective, adjective, noun — drawn from the identifier's own leading bytes.
 *
 * This is the derivation `@ozyman42/ozy-cli` already uses for passkey credential ids
 * (`CredentialId.humanReadableName` in its `common/crypto` module), applied here to an account id so that
 * the two read alike. Same word lists, same three non-overlapping bit windows over bytes 0 to 4 — 11 bits,
 * 11 bits, 12 bits — and the same modulo into the lists. The only difference is that ozy-cli prefixes its
 * tool name, which an account handle has no use for.
 *
 * `friendly-words` carries 1450 predicates and 3064 objects, so the three windows reach roughly six billion
 * names. That is not a uniqueness guarantee and is not asked to be one: `accounts.username` is unique in the
 * database, and registration draws a fresh id if the derived name is already taken.
 *
 * Note that the windows are narrower than the lists: 11 bits reaches 2048 of 1450 predicates and 12 bits
 * reaches 4096 of 3064 objects, so the modulo makes the low-indexed words slightly more likely. That bias is
 * inherited deliberately rather than corrected, because a handle derived here must match one derived there.
 */
export class NamingImpl extends implementing(appModules.Naming) implements INaming {
  *usernameFor(accountId: string): EffectGen<string, never> {
    const bytes = leadingBytes(accountId, 5);
    const [b0, b1, b2, b3, b4] = bytes as [number, number, number, number, number];
    const { predicates, objects } = friendlyWords;

    return [
      predicates[((b0 << 3) | (b1 >> 5)) % predicates.length],
      predicates[(((b1 & 0x1f) << 6) | (b2 >> 2)) % predicates.length],
      objects[(((b2 & 0x3) << 10) | (b3 << 2) | (b4 >> 6)) % objects.length],
    ].join("-");
  }
}

/**
 * The first `count` bytes of a uuid, read from its hex. Missing or malformed digits read as zero rather than
 * throwing: a handle is a display concern, and a caller has already validated the id's shape.
 */
const leadingBytes = (uuid: string, count: number): ReadonlyArray<number> => {
  const hex = uuid.replaceAll("-", "");
  return Array.from({ length: count }, (_unused, index) => {
    const byte = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16);
    return Number.isNaN(byte) ? 0 : byte;
  });
};
