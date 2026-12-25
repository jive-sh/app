import Foundation
import Security

/// Shared storage between the main Jive app and the `JiveCredentialProvider` extension.
///
/// The bearer `sessionToken` lives in the shared Data Protection Keychain (`kSecUseDataProtectionKeychain`), while
/// non-secret metadata (`serverUrl`, cached organizations, and cached passkeys) lives in the App Group `UserDefaults`.
final class JivePasskeyProviderStore {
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

  private func baseKeychainQuery() -> [String: Any] {
    var query: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: Self.keychainService,
      kSecAttrAccount as String: Self.keychainAccount,
      kSecUseDataProtectionKeychain as String: kCFBooleanTrue as Any,
    ]
    if let accessGroup = keychainAccessGroup {
      query[kSecAttrAccessGroup as String] = accessGroup
    }
    return query
  }

  func saveSession(token: String, serverUrl: String) throws {
    guard let data = token.data(using: .utf8) else {
      throw NSError(domain: "JivePasskeyProvider", code: 1, userInfo: [NSLocalizedDescriptionKey: "Invalid session token encoding"])
    }
    let query = baseKeychainQuery()
    SecItemDelete(query as CFDictionary)

    var item = query
    item[kSecValueData as String] = data
    item[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly

    let status = SecItemAdd(item as CFDictionary, nil)
    guard status == errSecSuccess else {
      throw NSError(
        domain: NSOSStatusErrorDomain,
        code: Int(status),
        userInfo: [NSLocalizedDescriptionKey: "Failed to store session token in shared Keychain (OSStatus \(status))"]
      )
    }

    defaults?.set(serverUrl, forKey: Self.serverUrlKey)
    defaults?.synchronize()
  }

  func saveOrganizationsJson(_ json: String) {
    defaults?.set(json, forKey: Self.organizationsKey)
    defaults?.synchronize()
  }

  func savePasskeysJson(_ json: String) {
    defaults?.set(json, forKey: Self.passkeysKey)
    defaults?.synchronize()
  }

  func clearAll() {
    SecItemDelete(baseKeychainQuery() as CFDictionary)
    defaults?.removeObject(forKey: Self.serverUrlKey)
    defaults?.removeObject(forKey: Self.organizationsKey)
    defaults?.removeObject(forKey: Self.passkeysKey)
    defaults?.synchronize()
  }
}
