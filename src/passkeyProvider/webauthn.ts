import { Option, pipe, Schema } from "effect";
import { base64ToBytes, byteAt, bytesToBase64, bytesToBase64Url, concatBytes, utf8ToBytes } from "./bytes";

/**
 * Pure WebAuthn wire-format builders and ECDSA DER/COSE/CBOR codecs shared across the TypeScript layer and mirrored
 * byte-for-byte in the iOS/macOS Swift extension and Android Kotlin provider.
 *
 * Matches the WebAuthn attestation/assertion structure used by `@jive-sh/jive` (`security-key/webauthn.ts`) and the
 * org-server passkey APIs (`keys:createPasskey`, `keys:signPasskeyAssertion`).
 */

export type Sha256Digest = (bytes: Uint8Array) => Uint8Array;

/** User Present (bit 0) + User Verified (bit 2). */
export const FLAG_UP_UV = 0x05;
/** User Present (bit 0) + User Verified (bit 2) + Attested Credential Data (bit 6). */
export const FLAG_UP_UV_AT = 0x45;
/** Backup Eligibility (bit 3) + Backup State (bit 4), for multi-device synced passkeys when requested. */
export const FLAG_BE_BS = 0x18;

/** CBOR initial byte + unsigned argument (lengths stay below 65536). */
function cborHeader(major: number, value: number): Uint8Array {
  if (value < 0 || !Number.isInteger(value)) {
    throw new Error(`Invalid CBOR argument: ${value}`);
  }
  if (value < 24) return new Uint8Array([(major << 5) | value]);
  if (value < 256) return new Uint8Array([(major << 5) | 24, value]);
  if (value < 65536) return new Uint8Array([(major << 5) | 25, (value >> 8) & 0xff, value & 0xff]);
  throw new Error(`CBOR length exceeds 65535: ${value}`);
}

function cborText(value: string): Uint8Array {
  const encoded = utf8ToBytes(value);
  return concatBytes([cborHeader(3, encoded.length), encoded]);
}

function cborBytes(value: Uint8Array): Uint8Array {
  return concatBytes([cborHeader(2, value.length), value]);
}

/** CBOR negative integer encodes `-1 - value` under major type 1. */
function cborNegative(value: number): Uint8Array {
  if (value >= 0 || !Number.isInteger(value)) {
    throw new Error(`Expected negative integer, got ${value}`);
  }
  return cborHeader(1, -1 - value);
}

/**
 * Encodes a 91-byte P-256 SubjectPublicKeyInfo (ending with `0x04 || x(32) || y(32)`) into a canonical CBOR
 * COSE_Key EC2 map `{ 1: 2, 3: -7, -1: 1, -2: x, -3: y }`.
 */
export function coseP256FromSpki(spki: Uint8Array): Uint8Array {
  if (spki.length !== 91 || byteAt(spki, spki.length - 65) !== 0x04) {
    throw new Error("Expected a 91-byte uncompressed P-256 SPKI public key");
  }
  const point = spki.subarray(spki.length - 65);
  const x = point.subarray(1, 33);
  const y = point.subarray(33, 65);
  return concatBytes([
    new Uint8Array([0xa5]),
    cborHeader(0, 1),
    cborHeader(0, 2),
    cborHeader(0, 3),
    cborNegative(-7),
    cborNegative(-1),
    cborHeader(0, 1),
    cborNegative(-2),
    cborBytes(x),
    cborNegative(-3),
    cborBytes(y),
  ]);
}

/** Encodes a positive big-endian integer component as a strict ASN.1 DER INTEGER TLV (`0x02 <len> <bytes>`). */
function encodeDerInteger(component: Uint8Array): Uint8Array {
  let start = 0;
  while (start < component.length - 1 && byteAt(component, start) === 0x00) {
    start++;
  }
  const trimmed = component.subarray(start);
  const needsLeadingZero = (byteAt(trimmed, 0) & 0x80) !== 0;
  const bodyLength = trimmed.length + (needsLeadingZero ? 1 : 0);
  const out = new Uint8Array(2 + bodyLength);
  out[0] = 0x02;
  out[1] = bodyLength;
  if (needsLeadingZero) {
    out[2] = 0x00;
    out.set(trimmed, 3);
  } else {
    out.set(trimmed, 2);
  }
  return out;
}

/**
 * Converts a 64-byte raw IEEE P1363 ECDSA P-256 signature (`r || s`, as returned by `keys:signPasskeyAssertion`) into
 * strict ASN.1 DER (`SEQUENCE { INTEGER r, INTEGER s }`), as required by WebAuthn, Apple's
 * `ASPasskeyAssertionCredential`, and Android Credential Manager.
 */
export function rawEcdsaToDer(raw: Uint8Array): Uint8Array {
  if (raw.length !== 64) {
    throw new Error(`Expected 64-byte raw P-256 ECDSA signature, got ${raw.length} bytes`);
  }
  const rDer = encodeDerInteger(raw.subarray(0, 32));
  const sDer = encodeDerInteger(raw.subarray(32, 64));
  const seqLength = rDer.length + sDer.length;
  // Max length of two 33-byte P-256 DER integers + 4 TLV headers is 70 bytes (< 128, short-form DER length).
  return concatBytes([new Uint8Array([0x30, seqLength]), rDer, sDer]);
}

/** Decodes an ASN.1 DER ECDSA P-256 signature back into its 64-byte raw `r || s` representation. */
export function derEcdsaToRaw(der: Uint8Array): Uint8Array {
  if (der.length < 8 || byteAt(der, 0) !== 0x30) {
    throw new Error("Invalid DER ECDSA signature: missing SEQUENCE tag");
  }
  const seqLen = byteAt(der, 1);
  if (seqLen + 2 !== der.length) {
    throw new Error("Invalid DER ECDSA signature: length mismatch");
  }
  const readInt = (offset: number): { readonly bytes: Uint8Array; readonly next: number } => {
    if (offset + 2 > der.length || byteAt(der, offset) !== 0x02) {
      throw new Error("Invalid DER ECDSA signature: missing INTEGER tag");
    }
    const len = byteAt(der, offset + 1);
    if (len === 0 || offset + 2 + len > der.length) {
      throw new Error("Invalid DER ECDSA signature: invalid INTEGER length");
    }
    let slice = der.subarray(offset + 2, offset + 2 + len);
    if (slice.length > 1 && byteAt(slice, 0) === 0x00) {
      slice = slice.subarray(1);
    }
    if (slice.length > 32) {
      throw new Error("Invalid DER ECDSA signature: integer exceeds 32 bytes");
    }
    const padded = new Uint8Array(32);
    padded.set(slice, 32 - slice.length);
    return { bytes: padded, next: offset + 2 + len };
  };
  const r = readInt(2);
  const s = readInt(r.next);
  if (s.next !== der.length) {
    throw new Error("Invalid DER ECDSA signature: trailing bytes");
  }
  return concatBytes([r.bytes, s.bytes]);
}

export function buildAttestationObject(authenticatorData: Uint8Array): Uint8Array {
  return concatBytes([
    new Uint8Array([0xa3]),
    cborText("fmt"),
    cborText("none"),
    cborText("attStmt"),
    new Uint8Array([0xa0]),
    cborText("authData"),
    cborBytes(authenticatorData),
  ]);
}

export function buildAssertionAuthenticatorData(input: {
  readonly rpId: string;
  readonly sha256: Sha256Digest;
  /** Whether the passkey is synced between devices. */
  readonly backupFlags: boolean;
}): Uint8Array {
  const rpIdHash = input.sha256(utf8ToBytes(input.rpId));
  const flags = FLAG_UP_UV | (input.backupFlags ? FLAG_BE_BS : 0);
  return concatBytes([rpIdHash, new Uint8Array([flags, 0, 0, 0, 0])]);
}

export function buildRegistrationAuthenticatorData(input: {
  readonly rpId: string;
  readonly credentialId: Uint8Array;
  readonly publicKeySpki: Uint8Array;
  readonly sha256: Sha256Digest;
  /** Whether the passkey is synced between devices. */
  readonly backupFlags: boolean;
}): Uint8Array {
  if (input.credentialId.length === 0 || input.credentialId.length > 1023) {
    throw new Error(`Invalid credentialId length: ${input.credentialId.length}`);
  }
  const rpIdHash = input.sha256(utf8ToBytes(input.rpId));
  const flags = FLAG_UP_UV_AT | (input.backupFlags ? FLAG_BE_BS : 0);
  const cose = coseP256FromSpki(input.publicKeySpki);
  return concatBytes([
    rpIdHash,
    new Uint8Array([flags, 0, 0, 0, 0]),
    new Uint8Array(16), // 16-byte zero AAGUID for `fmt: "none"`
    new Uint8Array([(input.credentialId.length >> 8) & 0xff, input.credentialId.length & 0xff]),
    input.credentialId,
    cose,
  ]);
}

export function buildClientDataJSON(input: {
  readonly kind: "create" | "get";
  readonly challengeBase64Url: string;
  readonly origin: string;
  /** Whether the page that asks is inside a frame of another site. */
  readonly crossOrigin: boolean;
  /** The app that asks, for an app rather than a page. */
  readonly maybeAndroidPackageName: Option.Option<string>;
}): Uint8Array {
  return utf8ToBytes(
    JSON.stringify({
      type: input.kind === "create" ? "webauthn.create" : "webauthn.get",
      challenge: input.challengeBase64Url,
      origin: input.origin,
      crossOrigin: input.crossOrigin,
      ...Option.match(input.maybeAndroidPackageName, { onNone: () => ({}), onSome: (androidPackageName) => ({ androidPackageName }) }),
    }),
  );
}

export function buildAssertionSignedBytes(input: { readonly authenticatorData: Uint8Array; readonly clientDataHash: Uint8Array }): Uint8Array {
  if (input.clientDataHash.length !== 32) {
    throw new Error(`Expected 32-byte clientDataHash, got ${input.clientDataHash.length}`);
  }
  return concatBytes([input.authenticatorData, input.clientDataHash]);
}

/**
 * Builds the W3C WebAuthn `RegistrationResponseJSON` expected by Android's
 * `CreatePublicKeyCredentialResponse(registrationResponseJson)`.
 */
export function buildCreatePublicKeyCredentialResponseJson(input: {
  readonly credentialIdBase64Url: string;
  readonly clientDataJSON: Uint8Array;
  readonly authenticatorData: Uint8Array;
  readonly attestationObject: Uint8Array;
  readonly publicKeySpki: Uint8Array;
}): string {
  return JSON.stringify({
    id: input.credentialIdBase64Url,
    rawId: input.credentialIdBase64Url,
    type: "public-key",
    authenticatorAttachment: "platform",
    response: {
      clientDataJSON: bytesToBase64Url(input.clientDataJSON),
      attestationObject: bytesToBase64Url(input.attestationObject),
      authenticatorData: bytesToBase64Url(input.authenticatorData),
      publicKey: bytesToBase64Url(input.publicKeySpki),
      publicKeyAlgorithm: -7,
      transports: ["internal", "hybrid"],
    },
    clientExtensionResults: {},
  });
}

/**
 * Builds the W3C WebAuthn `AuthenticationResponseJSON` expected by Android's
 * `GetPublicKeyCredentialResponse(authenticationResponseJson)`.
 */
export function buildGetPublicKeyCredentialResponseJson(input: {
  readonly credentialIdBase64Url: string;
  readonly clientDataJSON: Uint8Array;
  readonly authenticatorData: Uint8Array;
  readonly signatureDer: Uint8Array;
  readonly userHandle: Uint8Array;
}): string {
  return JSON.stringify({
    id: input.credentialIdBase64Url,
    rawId: input.credentialIdBase64Url,
    type: "public-key",
    authenticatorAttachment: "platform",
    response: {
      clientDataJSON: bytesToBase64Url(input.clientDataJSON),
      authenticatorData: bytesToBase64Url(input.authenticatorData),
      signature: bytesToBase64Url(input.signatureDer),
      userHandle: bytesToBase64Url(input.userHandle),
    },
    clientExtensionResults: {},
  });
}

/** Encodes binary bytes in Convex HTTP API (`convex_encoded_json`) `$bytes` form. */
export function convexEncodeBytes(bytes: Uint8Array): { readonly $bytes: string } {
  return { $bytes: bytesToBase64(bytes) };
}

const ConvexBytes = Schema.Struct({ $bytes: Schema.String });

/** Decodes a Convex HTTP API (`convex_encoded_json`) `$bytes` wrapper back to `Uint8Array`. */
export const convexDecodeBytes = (value: unknown): Uint8Array =>
  pipe(
    Schema.decodeUnknownOption(ConvexBytes)(value),
    Option.map(({ $bytes }) => base64ToBytes($bytes)),
    Option.getOrThrowWith(() => new Error("Expected Convex $bytes object")),
  );
