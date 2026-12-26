import AuthenticationServices
import ExpoModulesCore
import Foundation
#if canImport(UIKit)
import UIKit
#elseif canImport(AppKit)
import AppKit
#endif

private struct SyncedPasskeyIdentityPayload: Decodable {
  let organization: String
  let displayName: String
  let rpId: String
  let credentialId: String
  let publicKeySpki: String
  let userHandle: String
  let recordIdentifier: String
}

private func decodeBase64Url(_ input: String) -> Data? {
  var base64 = input
    .replacingOccurrences(of: "-", with: "+")
    .replacingOccurrences(of: "_", with: "/")
  let remainder = base64.count % 4
  if remainder > 0 {
    base64.append(String(repeating: "=", count: 4 - remainder))
  }
  return Data(base64Encoded: base64)
}

@MainActor
private func openSystemPasskeySettings() async -> Bool {
  #if targetEnvironment(macCatalyst)
  if let url = URL(string: "x-apple.systempreferences:com.apple.Passwords-Settings.extension"),
     await UIApplication.shared.open(url) {
    return true
  }
  guard let fallback = URL(string: UIApplication.openSettingsURLString) else {
    return false
  }
  return await UIApplication.shared.open(fallback)
  #elseif canImport(UIKit)
  guard let url = URL(string: UIApplication.openSettingsURLString) else {
    return false
  }
  return await UIApplication.shared.open(url)
  #elseif canImport(AppKit)
  guard let url = URL(string: "x-apple.systempreferences:com.apple.Passwords-Settings.extension") else {
    return false
  }
  return NSWorkspace.shared.open(url)
  #else
  return false
  #endif
}

public final class JivePasskeyProviderModule: Module {
  private let store = JivePasskeyProviderStore()

  public func definition() -> ModuleDefinition {
    Name("JivePasskeyProvider")

    AsyncFunction("syncSession") { (sessionToken: String, serverUrl: String) in
      try self.store.saveSession(token: sessionToken, serverUrl: serverUrl)
    }

    AsyncFunction("syncOrganizations") { (organizationsJson: String) in
      self.store.saveOrganizationsJson(organizationsJson)
    }

    AsyncFunction("syncPasskeys") { (identitiesJson: String) async throws in
      self.store.savePasskeysJson(identitiesJson)
      if #available(iOS 17.0, macOS 14.0, *) {
        let state = await ASCredentialIdentityStore.shared.state()
        guard state.isEnabled else { return }
        guard let data = identitiesJson.data(using: .utf8) else { return }
        let items = try JSONDecoder().decode([SyncedPasskeyIdentityPayload].self, from: data)
        let identities: [ASPasskeyCredentialIdentity] = items.compactMap { item in
          guard let credentialId = decodeBase64Url(item.credentialId),
                let userHandle = decodeBase64Url(item.userHandle)
          else {
            return nil
          }
          return ASPasskeyCredentialIdentity(
            relyingPartyIdentifier: item.rpId,
            userName: item.displayName,
            credentialID: credentialId,
            userHandle: userHandle,
            recordIdentifier: item.recordIdentifier
          )
        }
        try await ASCredentialIdentityStore.shared.replaceCredentialIdentities(identities)
      }
    }

    AsyncFunction("clearAll") { () async in
      self.store.clearAll()
      if #available(iOS 17.0, macOS 14.0, *) {
        try? await ASCredentialIdentityStore.shared.removeAllCredentialIdentities()
      }
    }

    AsyncFunction("getProviderState") { () async -> [String: Any] in
      let state = await ASCredentialIdentityStore.shared.state()
      return [
        "enabled": state.isEnabled,
        "supportsIncrementalUpdates": state.supportsIncrementalUpdates,
        "supported": true,
      ]
    }

    AsyncFunction("isProviderEnabled") { () async -> Bool in
      let state = await ASCredentialIdentityStore.shared.state()
      return state.isEnabled
    }

    AsyncFunction("openProviderSettings") { () async -> Bool in
      return await openSystemPasskeySettings()
    }
  }
}
