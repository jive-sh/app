import AuthenticationServices
import Foundation
import Security

/// Whether this system lets an app other than Apple's provide passkeys.
func systemTakesPasskeyProviders() -> Bool {
  if #available(iOS 17.0, macOS 14.0, *) {
    return true
  }
  return false
}

/// Opens the system's AutoFill provider settings, where a person turns Jive on. Answers whether they opened, which says
/// nothing of whether Jive was turned on. It is in this file because CI type-checks this one and not the Expo module.
@MainActor
func openSystemPasskeySettings() async -> Bool {
  guard #available(iOS 17.0, macOS 14.0, *) else {
    return false
  }
  do {
    try await ASSettingsHelper.openCredentialProviderAppSettings()
    return true
  } catch {
    return false
  }
}

/// Shared storage between the main Jive app and the `JiveCredentialProvider` extension.
///
/// The organization master key lives in the shared Data Protection Keychain (`kSecUseDataProtectionKeychain`), while
/// non-secret metadata (cached organizations and passkeys) lives in the App Group `UserDefaults`.
final class JivePasskeyProviderStore {
  static let defaultAppGroup = "group.sh.jive.app"
  static let keychainService = "sh.jive.app.passkey-provider"
  static let keychainAccount = "orgMasterKey"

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

  private func removeLegacySession() {
    var query = baseKeychainQuery()
    query[kSecAttrAccount as String] = "sessionToken"
    SecItemDelete(query as CFDictionary)
    defaults?.removeObject(forKey: "jive.passkeyProvider.serverUrl")
  }

  func saveOrgMasterKey(_ orgMasterKey: String) throws {
    removeLegacySession()
    let query = baseKeychainQuery()
    SecItemDelete(query as CFDictionary)

    var item = query
    item[kSecValueData as String] = Data(orgMasterKey.utf8)
    item[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly

    let status = SecItemAdd(item as CFDictionary, nil)
    guard status == errSecSuccess else {
      throw NSError(
        domain: NSOSStatusErrorDomain,
        code: Int(status),
        userInfo: [NSLocalizedDescriptionKey: "Failed to store organization master key in shared Keychain (OSStatus \(status))"]
      )
    }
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
    removeLegacySession()
    defaults?.removeObject(forKey: Self.organizationsKey)
    defaults?.removeObject(forKey: Self.passkeysKey)
    defaults?.synchronize()
  }
}
