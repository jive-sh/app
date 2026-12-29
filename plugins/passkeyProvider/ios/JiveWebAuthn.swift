import CryptoKit
import Foundation

enum JiveWebAuthnError: Error, LocalizedError {
  case invalidRawSignatureLength(Int)
  case invalidPublicKeySpki
  case invalidCredentialIdLength(Int)
  case invalidBase64

  var errorDescription: String? {
    switch self {
    case .invalidRawSignatureLength(let count):
      return "Expected 64-byte raw ECDSA signature, got \(count) bytes"
    case .invalidPublicKeySpki:
      return "Expected 91-byte uncompressed P-256 SPKI public key"
    case .invalidCredentialIdLength(let count):
      return "Invalid credentialId length: \(count)"
    case .invalidBase64:
      return "Invalid base64url payload"
    }
  }
}

/// Pure Swift WebAuthn attestation, authenticatorData, COSE_Key, and ASN.1 DER signature helpers.
/// Matches `src/passkeyProvider/webauthn.ts` and `@jive-sh/jive/src/modules/security-key/webauthn.ts` byte-for-byte.
enum JiveWebAuthn {
  /// UP | UV (0x05)
  static let flagUpUv: UInt8 = 0x05
  /// UP | UV | AT (0x45)
  static let flagUpUvAt: UInt8 = 0x45

  static func sha256(_ data: Data) -> Data {
    Data(SHA256.hash(data: data))
  }

  static func base64UrlEncode(_ data: Data) -> String {
    data.base64EncodedString()
      .replacingOccurrences(of: "+", with: "-")
      .replacingOccurrences(of: "/", with: "_")
      .replacingOccurrences(of: "=", with: "")
  }

  static func base64UrlDecode(_ input: String) throws -> Data {
    var base64 = input
      .trimmingCharacters(in: .whitespacesAndNewlines)
      .replacingOccurrences(of: "-", with: "+")
      .replacingOccurrences(of: "_", with: "/")
    let rem = base64.count % 4
    if rem > 0 {
      base64.append(String(repeating: "=", count: 4 - rem))
    }
    guard let data = Data(base64Encoded: base64) else {
      throw JiveWebAuthnError.invalidBase64
    }
    return data
  }

  static func orgSessionToken(orgMasterKey: String, organization: String) throws -> String {
    let key = try base64UrlDecode(orgMasterKey)
    guard key.count == 32 else { throw JiveWebAuthnError.invalidBase64 }
    let message = Data("jive-org-session-v1:\(organization)".utf8)
    let digest = HMAC<SHA256>.authenticationCode(for: message, using: SymmetricKey(data: key))
    return "jive_org_" + base64UrlEncode(Data(digest))
  }

  static func organizationUserHandle(_ organization: String) -> Data {
    Data("jive:\(organization)".utf8)
  }

  /// Converts a 64-byte raw IEEE P1363 ECDSA P-256 signature (`r || s`) returned by `keys:signPasskeyAssertion`
  /// into strict ASN.1 DER (`SEQUENCE { INTEGER r, INTEGER s }`), as required by `ASPasskeyAssertionCredential`.
  static func rawEcdsaToDer(_ raw: Data) throws -> Data {
    guard raw.count == 64 else {
      throw JiveWebAuthnError.invalidRawSignatureLength(raw.count)
    }
    let rDer = encodeDerInteger(raw.prefix(32))
    let sDer = encodeDerInteger(raw.suffix(32))
    var out = Data([0x30, UInt8(rDer.count + sDer.count)])
    out.append(rDer)
    out.append(sDer)
    return out
  }

  private static func encodeDerInteger(_ component: Data) -> Data {
    let bytes = [UInt8](component)
    var start = 0
    while start < bytes.count - 1 && bytes[start] == 0x00 {
      start += 1
    }
    let trimmed = bytes[start...]
    let needsZero = (trimmed.first ?? 0) & 0x80 != 0
    var out = Data([0x02, UInt8(trimmed.count + (needsZero ? 1 : 0))])
    if needsZero {
      out.append(0x00)
    }
    out.append(contentsOf: trimmed)
    return out
  }

  private static func cborHeader(major: UInt8, value: Int) -> Data {
    if value < 24 {
      return Data([(major << 5) | UInt8(value)])
    } else if value < 256 {
      return Data([(major << 5) | 24, UInt8(value)])
    } else {
      return Data([(major << 5) | 25, UInt8((value >> 8) & 0xff), UInt8(value & 0xff)])
    }
  }

  private static func cborText(_ value: String) -> Data {
    let utf8 = Data(value.utf8)
    return cborHeader(major: 3, value: utf8.count) + utf8
  }

  private static func cborBytes(_ data: Data) -> Data {
    cborHeader(major: 2, value: data.count) + data
  }

  private static func cborNegative(_ value: Int) -> Data {
    cborHeader(major: 1, value: -1 - value)
  }

  static func coseP256FromSpki(_ spki: Data) throws -> Data {
    guard spki.count == 91 else {
      throw JiveWebAuthnError.invalidPublicKeySpki
    }
    let point = spki.suffix(65)
    guard point.first == 0x04 else {
      throw JiveWebAuthnError.invalidPublicKeySpki
    }
    let xStart = point.index(after: point.startIndex)
    let yStart = point.index(xStart, offsetBy: 32)
    let x = Data(point[xStart..<yStart])
    let y = Data(point[yStart...])

    var out = Data([0xa5])
    out.append(cborHeader(major: 0, value: 1))
    out.append(cborHeader(major: 0, value: 2))
    out.append(cborHeader(major: 0, value: 3))
    out.append(cborNegative(-7))
    out.append(cborNegative(-1))
    out.append(cborHeader(major: 0, value: 1))
    out.append(cborNegative(-2))
    out.append(cborBytes(x))
    out.append(cborNegative(-3))
    out.append(cborBytes(y))
    return out
  }

  static func buildAssertionAuthenticatorData(rpId: String) -> Data {
    let rpIdHash = sha256(Data(rpId.utf8))
    return rpIdHash + Data([flagUpUv, 0, 0, 0, 0])
  }

  static func buildRegistrationAuthenticatorData(rpId: String, credentialId: Data, publicKeySpki: Data) throws -> Data {
    guard !credentialId.isEmpty, credentialId.count <= 1023 else {
      throw JiveWebAuthnError.invalidCredentialIdLength(credentialId.count)
    }
    let rpIdHash = sha256(Data(rpId.utf8))
    let cose = try coseP256FromSpki(publicKeySpki)
    var out = Data()
    out.append(rpIdHash)
    out.append(contentsOf: [flagUpUvAt, 0, 0, 0, 0])
    out.append(Data(repeating: 0, count: 16))
    out.append(contentsOf: [UInt8((credentialId.count >> 8) & 0xff), UInt8(credentialId.count & 0xff)])
    out.append(credentialId)
    out.append(cose)
    return out
  }

  static func buildAttestationObject(authenticatorData: Data) -> Data {
    var out = Data([0xa3])
    out.append(cborText("fmt"))
    out.append(cborText("none"))
    out.append(cborText("attStmt"))
    out.append(Data([0xa0]))
    out.append(cborText("authData"))
    out.append(cborBytes(authenticatorData))
    return out
  }
}
