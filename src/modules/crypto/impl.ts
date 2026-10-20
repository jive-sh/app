import { Effect } from "effect";
import { implementing, type EffectGen } from "effective-modules";
import { appModules } from "../index";
import type { ICrypto, MintedToken } from "./interface";
import { CryptoError } from "./interface";

/** GCM's standard nonce length. A fresh one per message; never reused under a key. */
const NONCE_BYTES = 12;
const TOKEN_BYTES = 32;

export class CryptoImpl extends implementing(appModules.Crypto) implements ICrypto {
  *uuid(): EffectGen<string, never> {
    return crypto.randomUUID();
  }

  *mintToken(prefix: string): EffectGen<MintedToken, never> {
    const token = `${prefix}${toBase64Url(crypto.getRandomValues(new Uint8Array(TOKEN_BYTES)))}`;
    return { token, tokenHash: yield* this.digest(token) };
  }

  *digest(value: string): EffectGen<string, never> {
    const hashed = yield* Effect.promise(() => crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
    return [...new Uint8Array(hashed)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  }

  digestsMatch(left: string, right: string): boolean {
    if (left.length !== right.length) return false;
    let difference = 0;
    for (let index = 0; index < left.length; index += 1) {
      difference |= left.charCodeAt(index) ^ right.charCodeAt(index);
    }
    return difference === 0;
  }

  *seal(key: Uint8Array, plaintext: string): EffectGen<string, CryptoError> {
    const nonce = crypto.getRandomValues(new Uint8Array(NONCE_BYTES));
    const ciphertext = yield* Effect.tryPromise({
      try: async () => new Uint8Array(await crypto.subtle.encrypt(
        { name: "AES-GCM", iv: asArrayBuffer(nonce) },
        await importKey(key, "encrypt"),
        new TextEncoder().encode(plaintext),
      )),
      catch: (cause) => new CryptoError({ operation: "seal", message: messageOf(cause) }),
    });
    return `${toBase64Url(nonce)}.${toBase64Url(ciphertext)}`;
  }

  *open(key: Uint8Array, sealed: string): EffectGen<string, CryptoError> {
    const [nonce, ciphertext, ...rest] = sealed.split(".");
    if (nonce === undefined || ciphertext === undefined || rest.length > 0) {
      return yield* Effect.fail(new CryptoError({ operation: "open", message: "Sealed value is not <nonce>.<ciphertext>" }));
    }
    return yield* Effect.tryPromise({
      try: async () => new TextDecoder().decode(await crypto.subtle.decrypt(
        { name: "AES-GCM", iv: asArrayBuffer(fromBase64Url(nonce)) },
        await importKey(key, "decrypt"),
        asArrayBuffer(fromBase64Url(ciphertext)),
      )),
      // A GCM tag mismatch is indistinguishable from a wrong key here, and deliberately so: the
      // caller learns the value cannot be opened, not which part was wrong.
      catch: () => new CryptoError({ operation: "open", message: "Sealed value could not be opened" }),
    });
  }
}

const importKey = (key: Uint8Array, usage: "encrypt" | "decrypt"): Promise<CryptoKey> =>
  crypto.subtle.importKey("raw", asArrayBuffer(key), { name: "AES-GCM" }, false, [usage]);

export const toBase64Url = (bytes: Uint8Array): string =>
  btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");

export const fromBase64Url = (value: string): Uint8Array =>
  Uint8Array.from(atob(value.replaceAll("-", "+").replaceAll("_", "/")), (char) => char.charCodeAt(0));

/**
 * Web Crypto takes an `ArrayBuffer`, and a `Uint8Array` may be a view into a larger one. Copying the
 * exact range is what keeps a view from silently contributing bytes that are not part of the value.
 */
const asArrayBuffer = (bytes: Uint8Array): ArrayBuffer =>
  bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;

const messageOf = (cause: unknown): string => cause instanceof Error ? cause.message : String(cause);
