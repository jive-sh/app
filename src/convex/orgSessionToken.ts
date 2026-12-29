/**
 * Domain-separated per-organization session credential derivation, matching `@jive-sh/server` and
 * `jive-abstract-organization` byte-for-byte:
 *
 * 1. `orgMaster = HMAC-SHA256(key = UTF8(sessionToken), data = UTF8("jive-org-master-v1"))`
 * 2. `orgToken  = "jive_org_" + base64url(HMAC-SHA256(key = orgMaster, data = UTF8("jive-org-session-v1:" + organization)))`
 *
 * Implemented with pure-JS SHA-256 + HMAC-SHA256 so it works identically across Web, Node/Bun, and React Native
 * Hermes (where `crypto.subtle` may be unavailable) with zero network calls to `@jive-sh/server`.
 */

export const ORG_MASTER_LABEL = "jive-org-master-v1";
export const ORG_SESSION_LABEL_PREFIX = "jive-org-session-v1:";
export const ORG_SESSION_TOKEN_PREFIX = "jive_org_";

const makeBigEndianU32View = (values: ReadonlyArray<number>): DataView => {
  const view = new DataView(new ArrayBuffer(values.length * 4));
  let offset = 0;
  for (const value of values) {
    view.setUint32(offset, value, false);
    offset += 4;
  }
  return view;
};

const SHA256_K_VIEW = makeBigEndianU32View([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74,
  0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d,
  0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e,
  0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5,
  0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

const SHA256_INIT = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19] as const;

const rotr = (value: number, bits: number): number => (value >>> bits) | (value << (32 - bits));

const utf8Encode = (text: string): Uint8Array => {
  const bytes: Array<number> = [];
  for (let i = 0; i < text.length; i += 1) {
    let code = text.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        code = ((code - 0xd800) << 10) + (next - 0xdc00) + 0x10000;
        i += 1;
      }
    }
    if (code < 0x80) {
      bytes.push(code);
    } else if (code < 0x800) {
      bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else if (code < 0x10000) {
      bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    } else {
      bytes.push(0xf0 | (code >> 18), 0x80 | ((code >> 12) & 0x3f), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    }
  }
  return new Uint8Array(bytes);
};

export const sha256Bytes = (data: Uint8Array): Uint8Array => {
  const bitLenHi = Math.floor((data.length * 8) / 0x100000000);
  const bitLenLo = (data.length * 8) >>> 0;
  const paddedLen = Math.ceil((data.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(data);
  padded[data.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, bitLenHi, false);
  view.setUint32(paddedLen - 4, bitLenLo, false);

  let h0: number = SHA256_INIT[0];
  let h1: number = SHA256_INIT[1];
  let h2: number = SHA256_INIT[2];
  let h3: number = SHA256_INIT[3];
  let h4: number = SHA256_INIT[4];
  let h5: number = SHA256_INIT[5];
  let h6: number = SHA256_INIT[6];
  let h7: number = SHA256_INIT[7];

  const wView = new DataView(new ArrayBuffer(64 * 4));
  const getW = (index: number): number => wView.getUint32(index * 4, false);
  const setW = (index: number, value: number): void => {
    wView.setUint32(index * 4, value, false);
  };

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      setW(i, view.getUint32(offset + i * 4, false));
    }
    for (let i = 16; i < 64; i += 1) {
      const w15 = getW(i - 15);
      const w2 = getW(i - 2);
      const s0 = rotr(w15, 7) ^ rotr(w15, 18) ^ (w15 >>> 3);
      const s1 = rotr(w2, 17) ^ rotr(w2, 19) ^ (w2 >>> 10);
      setW(i, (getW(i - 16) + s0 + getW(i - 7) + s1) >>> 0);
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i += 1) {
      const s1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + s1 + ch + SHA256_K_VIEW.getUint32(i * 4, false) + getW(i)) >>> 0;
      const s0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (s0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  const out = new Uint8Array(32);
  const outView = new DataView(out.buffer);
  outView.setUint32(0, h0, false);
  outView.setUint32(4, h1, false);
  outView.setUint32(8, h2, false);
  outView.setUint32(12, h3, false);
  outView.setUint32(16, h4, false);
  outView.setUint32(20, h5, false);
  outView.setUint32(24, h6, false);
  outView.setUint32(28, h7, false);
  return out;
};

export const hmacSha256Bytes = (key: Uint8Array, data: Uint8Array): Uint8Array => {
  const blockKey = new Uint8Array(64);
  if (key.length > 64) {
    blockKey.set(sha256Bytes(key));
  } else {
    blockKey.set(key);
  }
  const blockKeyView = new DataView(blockKey.buffer);
  const inner = new Uint8Array(64 + data.length);
  const outer = new Uint8Array(64 + 32);
  for (let i = 0; i < 64; i += 1) {
    const byte = blockKeyView.getUint8(i);
    inner[i] = byte ^ 0x36;
    outer[i] = byte ^ 0x5c;
  }
  inner.set(data, 64);
  outer.set(sha256Bytes(inner), 64);
  return sha256Bytes(outer);
};

const BASE64URL_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

const toBase64Url = (bytes: Uint8Array): string => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let result = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = view.getUint8(i);
    const b1 = i + 1 < bytes.length ? view.getUint8(i + 1) : 0;
    const b2 = i + 2 < bytes.length ? view.getUint8(i + 2) : 0;
    const triple = (b0 << 16) | (b1 << 8) | b2;
    result += BASE64URL_ALPHABET.charAt((triple >>> 18) & 0x3f);
    result += BASE64URL_ALPHABET.charAt((triple >>> 12) & 0x3f);
    if (i + 1 < bytes.length) result += BASE64URL_ALPHABET.charAt((triple >>> 6) & 0x3f);
    if (i + 2 < bytes.length) result += BASE64URL_ALPHABET.charAt(triple & 0x3f);
  }
  return result;
};

const orgMasterBytes = (sessionToken: string) => hmacSha256Bytes(utf8Encode(sessionToken), utf8Encode(ORG_MASTER_LABEL));

/** Only the unpadded base64url master key crosses the native passkey bridge. */
export const deriveOrgMasterKey = (sessionToken: string): string => toBase64Url(orgMasterBytes(sessionToken));

export const deriveOrgSessionToken = (sessionToken: string, organization: string): string => {
  const derived = hmacSha256Bytes(orgMasterBytes(sessionToken), utf8Encode(ORG_SESSION_LABEL_PREFIX + organization));
  return ORG_SESSION_TOKEN_PREFIX + toBase64Url(derived);
};
