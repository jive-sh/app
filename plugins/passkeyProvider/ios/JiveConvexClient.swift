import CryptoKit
import Foundation

enum JiveConvexError: Error, LocalizedError {
  case invalidUrl(String)
  case httpError(Int, String)
  case convexError(String)
  case malformedResponse(String)

  var errorDescription: String? {
    switch self {
    case .invalidUrl(let url):
      return "Invalid Convex server URL: \(url)"
    case .httpError(let status, let body):
      return "Convex HTTP \(status): \(body)"
    case .convexError(let message):
      return message
    case .malformedResponse(let detail):
      return "Malformed Convex response: \(detail)"
    }
  }
}

struct JiveOrgPasskeyResult {
  let credentialId: String
  let publicKeySpki: String
  let rpId: String
}

/// Minimal Convex HTTP API (`/api/action`) client using `convex_encoded_json` and `$bytes`.
final class JiveConvexClient {
  private let session: URLSession

  init(timeoutSeconds: TimeInterval = 15) {
    let config = URLSessionConfiguration.ephemeral
    config.timeoutIntervalForRequest = timeoutSeconds
    config.timeoutIntervalForResource = timeoutSeconds
    self.session = URLSession(configuration: config)
  }

  /// Derives the per-organization session credential (`jive_org_...`) locally from `sessionToken` via two-stage
  /// HMAC-SHA256 with zero network calls to `@jive-sh/server`.
  func deriveOrganizationSessionToken(sessionToken: String, organization: String) -> String {
    let sessionKey = SymmetricKey(data: Data(sessionToken.utf8))
    let orgMaster = Data(HMAC<SHA256>.authenticationCode(for: Data("jive-org-master-v1".utf8), using: sessionKey))
    let derived = Data(
      HMAC<SHA256>.authenticationCode(
        for: Data("jive-org-session-v1:\(organization)".utf8),
        using: SymmetricKey(data: orgMaster)
      )
    )
    let encoded = derived.base64EncodedString()
      .replacingOccurrences(of: "+", with: "-")
      .replacingOccurrences(of: "/", with: "_")
      .replacingOccurrences(of: "=", with: "")
    return "jive_org_\(encoded)"
  }

  /// Calls `keys:createPasskey` on the organization's Convex server (`fmt: "none"`, P-256 SPKI).
  func createPasskey(orgConvexUrl: String, orgSessionToken: String, rpId: String, origin: String? = nil, challenge: String? = nil) async throws -> JiveOrgPasskeyResult {
    var args: [String: Any] = ["rpId": rpId, "sessionToken": orgSessionToken]
    if let origin { args["origin"] = origin }
    if let challenge { args["challenge"] = challenge }
    let value = try await invoke(
      baseUrl: orgConvexUrl,
      endpoint: "api/action",
      path: "keys:createPasskey",
      args: args,
      bearerToken: nil
    )
    return try parsePasskeyRecord(value)
  }

  /// Calls `keys:signPasskeyAssertion` on the organization's Convex server, returning 64-byte raw ECDSA `r || s`.
  func signPasskeyAssertion(orgConvexUrl: String, orgSessionToken: String, rpId: String, credentialId: String, signedBytes: Data) async throws -> Data {
    let value = try await invoke(
      baseUrl: orgConvexUrl,
      endpoint: "api/action",
      path: "keys:signPasskeyAssertion",
      args: [
        "rpId": rpId,
        "credentialId": credentialId,
        "signedBytes": ["$bytes": signedBytes.base64EncodedString()],
        "sessionToken": orgSessionToken,
      ],
      bearerToken: nil
    )
    guard let dict = value as? [String: Any],
          let sigWrapper = dict["signature"] as? [String: Any],
          let sigBase64 = sigWrapper["$bytes"] as? String,
          let rawSignature = Data(base64Encoded: sigBase64)
    else {
      throw JiveConvexError.malformedResponse("Missing $bytes signature in keys:signPasskeyAssertion response")
    }
    return rawSignature
  }

  private func parsePasskeyRecord(_ value: Any) throws -> JiveOrgPasskeyResult {
    guard let dict = value as? [String: Any],
          let credentialId = dict["credentialId"] as? String,
          let publicKeySpki = dict["publicKeySpki"] as? String,
          let rpId = dict["rpId"] as? String
    else {
      throw JiveConvexError.malformedResponse("Expected { credentialId, publicKeySpki, rpId }")
    }
    return JiveOrgPasskeyResult(credentialId: credentialId, publicKeySpki: publicKeySpki, rpId: rpId)
  }

  private func invoke(
    baseUrl: String,
    endpoint: String,
    path: String,
    args: [String: Any],
    bearerToken: String?
  ) async throws -> Any {
    let trimmed = baseUrl.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
    guard let url = URL(string: "\(trimmed)/\(endpoint)") else {
      throw JiveConvexError.invalidUrl(baseUrl)
    }

    var request = URLRequest(url: url)
    request.httpMethod = "POST"
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    if let bearerToken {
      request.setValue("Bearer \(bearerToken)", forHTTPHeaderField: "Authorization")
    }

    let payload: [String: Any] = [
      "path": path,
      "format": "convex_encoded_json",
      "args": [args],
    ]
    request.httpBody = try JSONSerialization.data(withJSONObject: payload, options: [])

    let (data, response) = try await session.data(for: request)
    guard let http = response as? HTTPURLResponse else {
      throw JiveConvexError.malformedResponse("Non-HTTP response")
    }
    guard let json = try? JSONSerialization.jsonObject(with: data, options: []) as? [String: Any] else {
      let text = String(data: data, encoding: .utf8) ?? ""
      throw JiveConvexError.httpError(http.statusCode, text)
    }

    let status = json["status"] as? String
    if status == "success" {
      return json["value"] ?? NSNull()
    }
    if status == "error" {
      let message = (json["errorMessage"] as? String) ?? "Convex call failed"
      throw JiveConvexError.convexError(message)
    }
    let text = String(data: data, encoding: .utf8) ?? ""
    throw JiveConvexError.httpError(http.statusCode, text)
  }
}
