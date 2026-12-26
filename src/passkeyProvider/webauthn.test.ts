import { createHash, generateKeyPairSync, sign, verify } from "node:crypto";
import { describe, expect, test } from "bun:test";
import { Option, Schema } from "effect";
import { base64ToBytes, base64UrlToBytes, byteAt, bytesToBase64, bytesToBase64Url, equalBytes, utf8ToBytes } from "./bytes";
import {
  buildAssertionAuthenticatorData,
  buildAssertionSignedBytes,
  buildAttestationObject,
  buildClientDataJSON,
  buildCreatePublicKeyCredentialResponseJson,
  buildGetPublicKeyCredentialResponseJson,
  buildRegistrationAuthenticatorData,
  convexDecodeBytes,
  convexEncodeBytes,
  coseP256FromSpki,
  derEcdsaToRaw,
  FLAG_BE_BS,
  FLAG_UP_UV,
  FLAG_UP_UV_AT,
  rawEcdsaToDer,
} from "./webauthn";

const sha256 = (bytes: Uint8Array): Uint8Array => new Uint8Array(createHash("sha256").update(bytes).digest());
/** The bytes from `start` on, as many as are expected there. */
const at = (bytes: Uint8Array, start: number, length = 1): ReadonlyArray<number> => Array.from(bytes.subarray(start, start + length));

const Response = Schema.fromJsonString(
  Schema.Struct({
    id: Schema.String,
    type: Schema.String,
    response: Schema.Record(Schema.String, Schema.Unknown),
  }),
);
const readResponse = (json: string) => {
  const { id, type, response } = Schema.decodeUnknownSync(Response)(json);
  return { id, type, response, bytesOf: (name: string) => base64UrlToBytes(String(response[name])) };
};

describe("base64 and base64url codecs", () => {
  test("round-trips empty and arbitrary byte lengths without padding in base64url", () => {
    for (const length of [0, 1, 2, 3, 4, 31, 32, 33, 64, 91]) {
      const sample = new Uint8Array(length);
      for (let i = 0; i < length; i++) sample[i] = (i * 73 + 19) & 0xff;
      const b64 = bytesToBase64(sample);
      const b64url = bytesToBase64Url(sample);
      expect(b64url).not.toContain("+");
      expect(b64url).not.toContain("/");
      expect(b64url).not.toContain("=");
      expect(equalBytes(base64ToBytes(b64), sample)).toBe(true);
      expect(equalBytes(base64UrlToBytes(b64url), sample)).toBe(true);
    }
  });

  test("rejects malformed base64 lengths and characters", () => {
    expect(() => base64UrlToBytes("a")).toThrow();
    expect(() => base64UrlToBytes("ab$d")).toThrow("Invalid base64 character at index 2");
  });
});

describe("raw ECDSA r||s <-> ASN.1 DER conversion", () => {
  test("handles high-bit integers (prepends 0x00) and strips leading zeros", () => {
    const raw = new Uint8Array(64);
    // r has MSB set -> needs leading 0x00 (33 bytes)
    raw[0] = 0x80;
    raw[31] = 0x01;
    // s has 30 leading zeros -> trims to 2 bytes (0x00, 0x00, ..., 0x01, 0x02)
    raw[62] = 0x01;
    raw[63] = 0x02;

    const der = rawEcdsaToDer(raw);
    expect(at(der, 0, 2)).toEqual([0x30, der.length - 2]);
    // r TLV: 0x02, 0x21 (33), 0x00, 0x80, ..., 0x01
    expect(at(der, 2, 4)).toEqual([0x02, 33, 0x00, 0x80]);
    // s TLV starts at 2 + 2 + 33 = 37: 0x02, 0x02, 0x01, 0x02
    expect(at(der, 37, 4)).toEqual([0x02, 2, 0x01, 0x02]);
    expect(equalBytes(derEcdsaToRaw(der), raw)).toBe(true);
  });

  test("preserves single 0x00 byte for an all-zero component", () => {
    const raw = new Uint8Array(64);
    raw[63] = 0x7f;
    const der = rawEcdsaToDer(raw);
    expect(Array.from(der)).toEqual([0x30, 0x06, 0x02, 0x01, 0x00, 0x02, 0x01, 0x7f]);
    expect(equalBytes(derEcdsaToRaw(der), raw)).toBe(true);
  });

  test("converts a real Node crypto P-256 IEEE P1363 signature into a cryptographically verifiable DER signature", () => {
    const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
    const message = utf8ToBytes("authenticatorData-plus-clientDataHash");
    const rawSig = new Uint8Array(sign("sha256", message, { key: privateKey, dsaEncoding: "ieee-p1363" }));
    expect(rawSig.length).toBe(64);

    const derSig = rawEcdsaToDer(rawSig);
    expect(verify("sha256", message, { key: publicKey, dsaEncoding: "der" }, derSig)).toBe(true);
    expect(equalBytes(derEcdsaToRaw(derSig), rawSig)).toBe(true);
  });

  test("rejects non-64-byte raw signatures", () => {
    expect(() => rawEcdsaToDer(new Uint8Array(63))).toThrow();
    expect(() => rawEcdsaToDer(new Uint8Array(65))).toThrow();
  });
});

describe("WebAuthn attestation, COSE_Key, and assertion payloads", () => {
  test("encodes a real P-256 SPKI into COSE_Key EC2 and fmt:none CBOR attestationObject", () => {
    const { publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
    const spki = new Uint8Array(publicKey.export({ type: "spki", format: "der" }));
    expect(spki.length).toBe(91);

    const cose = coseP256FromSpki(spki);
    // 0xa5 (5-item map), 1:2 (EC2), 3:-7 (ES256), -1:1 (P-256), -2:x(32), -3:y(32)
    expect(at(cose, 0)).toEqual([0xa5]);
    expect(cose.length).toBe(77);

    const credentialId = new Uint8Array(32).fill(0xab);
    const authData = buildRegistrationAuthenticatorData({
      rpId: "github.com",
      credentialId,
      publicKeySpki: spki,
      sha256,
      backupFlags: false,
    });
    expect(equalBytes(authData.subarray(0, 32), sha256(utf8ToBytes("github.com")))).toBe(true);
    expect(at(authData, 32)).toEqual([FLAG_UP_UV_AT]);
    expect(Array.from(authData.subarray(33, 37))).toEqual([0, 0, 0, 0]); // counter
    expect(Array.from(authData.subarray(37, 53))).toEqual(new Array(16).fill(0)); // zero AAGUID
    expect((byteAt(authData, 53) << 8) | byteAt(authData, 54)).toBe(32);
    expect(equalBytes(authData.subarray(55, 87), credentialId)).toBe(true);
    expect(equalBytes(authData.subarray(87), cose)).toBe(true);

    const attestation = buildAttestationObject(authData);
    // Begins with CBOR map(3), text("fmt"), text("none"), text("attStmt"), map(0), text("authData"), bstr(...)
    expect(at(attestation, 0)).toEqual([0xa3]);
    const asLatin1 = Buffer.from(attestation).toString("latin1");
    expect(asLatin1).toContain("fmt");
    expect(asLatin1).toContain("none");
    expect(asLatin1).toContain("attStmt");
    expect(asLatin1).toContain("authData");
  });

  test("rejects malformed P-256 SPKI keys", () => {
    expect(() => coseP256FromSpki(new Uint8Array(90))).toThrow();
    const badPrefix = new Uint8Array(91);
    badPrefix[91 - 65] = 0x02;
    expect(() => coseP256FromSpki(badPrefix)).toThrow();
  });

  test("builds assertion authenticatorData, signedBytes, and Android WebAuthn JSON responses", () => {
    const authData = buildAssertionAuthenticatorData({ rpId: "example.com", sha256, backupFlags: false });
    expect(authData.length).toBe(37);
    expect(equalBytes(authData.subarray(0, 32), sha256(utf8ToBytes("example.com")))).toBe(true);
    expect(at(authData, 32)).toEqual([FLAG_UP_UV]);

    const syncedAuthData = buildAssertionAuthenticatorData({ rpId: "example.com", sha256, backupFlags: true });
    expect(at(syncedAuthData, 32)).toEqual([FLAG_UP_UV | FLAG_BE_BS]);

    const page = {
      kind: "get" as const,
      challengeBase64Url: "dGVzdC1jaGFsbGVuZ2U",
      origin: "https://example.com",
      crossOrigin: false,
      maybeAndroidPackageName: Option.none<string>(),
    };
    const clientDataJSON = buildClientDataJSON(page);
    // The site checks the signature over these exact bytes, so their order and their names never change.
    const signed = `{"type":"webauthn.get","challenge":"dGVzdC1jaGFsbGVuZ2U","origin":"https://example.com","crossOrigin":`;
    expect(new TextDecoder().decode(clientDataJSON)).toBe(`${signed}false}`);
    expect(new TextDecoder().decode(buildClientDataJSON({ ...page, crossOrigin: true, maybeAndroidPackageName: Option.some("com.example.app") }))).toBe(
      `${signed}true,"androidPackageName":"com.example.app"}`,
    );

    const clientDataHash = sha256(clientDataJSON);
    const signedBytes = buildAssertionSignedBytes({ authenticatorData: authData, clientDataHash });
    expect(signedBytes.length).toBe(69);
    expect(equalBytes(signedBytes.subarray(0, 37), authData)).toBe(true);
    expect(equalBytes(signedBytes.subarray(37), clientDataHash)).toBe(true);

    const sigDer = rawEcdsaToDer(new Uint8Array(64).fill(0x11));
    const userHandle = utf8ToBytes("jive:acme");
    const signedIn = readResponse(
      buildGetPublicKeyCredentialResponseJson({
        credentialIdBase64Url: "cred-123",
        clientDataJSON,
        authenticatorData: authData,
        signatureDer: sigDer,
        userHandle,
      }),
    );
    expect(signedIn).toMatchObject({ id: "cred-123", type: "public-key" });
    expect(equalBytes(signedIn.bytesOf("signature"), sigDer)).toBe(true);
    expect(equalBytes(signedIn.bytesOf("userHandle"), userHandle)).toBe(true);

    const { publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
    const spki = new Uint8Array(publicKey.export({ type: "spki", format: "der" }));
    const regAuthData = buildRegistrationAuthenticatorData({
      rpId: "example.com",
      credentialId: utf8ToBytes("cred-123"),
      publicKeySpki: spki,
      sha256,
      backupFlags: false,
    });
    const attestationObject = buildAttestationObject(regAuthData);
    const created = readResponse(
      buildCreatePublicKeyCredentialResponseJson({
        credentialIdBase64Url: "cred-123",
        clientDataJSON: buildClientDataJSON({ ...page, kind: "create" }),
        authenticatorData: regAuthData,
        attestationObject,
        publicKeySpki: spki,
      }),
    );
    expect(created).toMatchObject({ id: "cred-123", response: { publicKeyAlgorithm: -7, transports: ["internal", "hybrid"] } });
    expect(equalBytes(created.bytesOf("attestationObject"), attestationObject)).toBe(true);
  });

  test("encodes and decodes Convex $bytes wrappers", () => {
    const sample = new Uint8Array([0, 1, 2, 127, 128, 255]);
    const encoded = convexEncodeBytes(sample);
    expect(encoded).toEqual({ $bytes: bytesToBase64(sample) });
    expect(equalBytes(convexDecodeBytes(encoded), sample)).toBe(true);
    expect(() => convexDecodeBytes({ wrong: "shape" })).toThrow();
  });
});
