import Foundation
import Security

/// Shared App Group + Data Protection Keychain reader/writer used inside the `JiveCredentialProvider` extension.
final class JiveSharedStore {
  static let defaultAppGroup = "group.sh.jive.app"
  static let keychainService = "sh.jive.app.passkey-provider"
  static let keychainAccount = "sessionToken"

  private static let serverUrlKey = "jive.passkeyProvider.serverUrl"
  private static let organizationsKey = "jive.passkeyProvider.organizationsJson"
  private static let passkeysKey = "jive.passkeyProvider.passkeysJson"

  let appGroup: String
  let keychainAccessGroup: String?
  private let defaults: UserDefaults?

  init(bundle: Bundle = .main) {
    let configuredGroup = bundle.object(forInfoDictionaryKey: "JiveAppGroupIdentifier") as? String
    self.appGroup = (configuredGroup?.isEmpty == false ? configuredGroup! : Self.defaultAppGroup)
    let prefix = (bundle.object(forInfoDictionaryKey: "JiveAppIdentifierPrefix") as? String) ?? ""
    self.keychainAccessGroup = prefix.isEmpty ? nil : "\(prefix)\(self.appGroup)"
    self.defaults = UserDefaults(suiteName: self.appGroup)
  }

  func readSessionToken() -> String? {
    var query: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: Self.keychainService,
      kSecAttrAccount as String: Self.keychainAccount,
      kSecUseDataProtectionKeychain as String: kCFBooleanTrue as Any,
      kSecReturnData as String: kCFBooleanTrue as Any,
      kSecMatchLimit as String: kSecMatchLimitOne,
    ]
    if let accessGroup = keychainAccessGroup {
      query[kSecAttrAccessGroup as String] = accessGroup
    }
    var result: AnyObject?
    let status = SecItemCopyMatching(query as CFDictionary, &result)
    guard status == errSecSuccess, let data = result as? Data else {
      return nil
    }
    let token = String(data: data, encoding: .utf8)
    return token?.isEmpty == false ? token : nil
  }

  func readServerUrl() -> String? {
    guard let url = defaults?.string(forKey: Self.serverUrlKey), !url.isEmpty else {
      return nil
    }
    return url.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
  }

  func readOrganizations() -> [JiveCachedOrganization] {
    guard let json = defaults?.string(forKey: Self.organizationsKey),
          let data = json.data(using: .utf8),
          let decoded = try? JSONDecoder().decode([JiveCachedOrganization].self, from: data)
    else {
      return []
    }
    return decoded
  }

  func readPasskeys() -> [JiveCachedPasskey] {
    guard let json = defaults?.string(forKey: Self.passkeysKey),
          let data = json.data(using: .utf8),
          let decoded = try? JSONDecoder().decode([JiveCachedPasskey].self, from: data)
    else {
      return []
    }
    return decoded
  }

  func savePasskey(_ passkey: JiveCachedPasskey) {
    var current = readPasskeys().filter { $0.recordIdentifier != passkey.recordIdentifier }
    current.append(passkey)
    current.sort { lhs, rhs in
      if lhs.organization != rhs.organization { return lhs.organization < rhs.organization }
      if lhs.rpId != rhs.rpId { return lhs.rpId < rhs.rpId }
      return lhs.credentialId < rhs.credentialId
    }
    if let encoded = try? JSONEncoder().encode(current),
       let json = String(data: encoded, encoding: .utf8) {
      defaults?.set(json, forKey: Self.passkeysKey)
      defaults?.synchronize()
    }
  }
}
