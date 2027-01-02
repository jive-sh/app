import AuthenticationServices
import Foundation
import LocalAuthentication

struct JiveCachedOrganization: Codable, Equatable {
  let name: String
  let convexUrl: String

  var displayName: String {
    "Jive (\(name))"
  }
}

struct JiveCachedPasskey: Codable, Equatable {
  let organization: String
  let displayName: String
  let rpId: String
  let credentialId: String
  let publicKeySpki: String
  let userHandle: String
  let recordIdentifier: String
}

struct JivePasskeyOffer: Equatable {
  let organization: JiveCachedOrganization
  let passkey: JiveCachedPasskey
}

struct JiveOrgPasskeyResult: Equatable {
  let credentialId: String
  let publicKeySpki: String
  let rpId: String
}

/// The cached passkeys that can answer a website's request: ones it accepts, of an organization the account owns.
/// `acceptedCredentialIds` are Base64URL without padding, and empty when the site lists none and takes any of its own.
/// Nothing is shown or signed with that this doesn't answer.
func jivePasskeyOffers(
  rpId: String,
  acceptedCredentialIds: Set<String>,
  passkeys: [JiveCachedPasskey],
  ownedOrganizations: [JiveCachedOrganization]
) -> [JivePasskeyOffer] {
  passkeys.compactMap { passkey in
    guard passkey.rpId.lowercased() == rpId.lowercased(),
          acceptedCredentialIds.isEmpty || acceptedCredentialIds.contains(passkey.credentialId),
          let organization = ownedOrganizations.first(where: { $0.name == passkey.organization })
    else {
      return nil
    }
    return JivePasskeyOffer(organization: organization, passkey: passkey)
  }
}

/// Whether a website wants proof that the person is the device's owner: WebAuthn's `userVerification`.
enum JiveUserVerification: Equatable {
  case required
  case preferred
  case discouraged

  /// WebAuthn takes a missing or unknown value as `preferred`.
  init(rawPreference: String?) {
    switch rawPreference {
    case "required":
      self = .required
    case "discouraged":
      self = .discouraged
    default:
      self = .preferred
    }
  }

  @available(iOS 17.0, macOS 14.0, *)
  init(preference: ASAuthorizationPublicKeyCredentialUserVerificationPreference) {
    self.init(rawPreference: preference.rawValue)
  }
}

/// What Jive does about `userVerification` before creating a passkey or signing in with one.
enum JiveVerificationStep: Equatable {
  case prompt
  case proceedUnverified
  case refuse
}

/// Matches Android's `verificationStepFor` (`UserVerification.kt`):
/// - `required`: prompt when Face ID, Touch ID, or a passcode can be evaluated; refuse otherwise.
/// - `preferred` (or unspecified): prompt when available; proceed unverified (`UV = 0`) when the device has no passcode.
/// - `discouraged`: proceed unverified (`UV = 0`) without prompting.
func jiveVerificationStep(for userVerification: JiveUserVerification, canEvaluatePolicy: Bool) -> JiveVerificationStep {
  switch userVerification {
  case .required:
    return canEvaluatePolicy ? .prompt : .refuse
  case .preferred:
    return canEvaluatePolicy ? .prompt : .proceedUnverified
  case .discouraged:
    return .proceedUnverified
  }
}

/// Outcome of a single OS local authentication prompt (`LAContext.evaluatePolicy(.deviceOwnerAuthentication, ...)`).
enum JiveLocalAuthResult: Equatable {
  case verified
  case cancelled
  case policyUnavailable
  case failed(String)
}

/// Injectable seam for Face ID, Touch ID, or device passcode verification.
protocol JiveUserVerifier: AnyObject {
  func canEvaluateDeviceOwnerAuthentication() -> Bool
  func evaluateDeviceOwnerAuthentication(localizedReason: String) async -> JiveLocalAuthResult
  func invalidateActiveAuthentication()
}

/// Evaluates `LAPolicy.deviceOwnerAuthentication` (Face ID, Touch ID, Optic ID, or device passcode / Mac password)
/// on a fresh `LAContext` per request. Never uses `.deviceOwnerAuthenticationWithBiometrics` alone so passcode
/// fallback always works, and sets `touchIDAuthenticationAllowableReuseDuration = 0` so each passkey request
/// requires fresh verification.
final class JiveLocalAuthenticationVerifier: JiveUserVerifier {
  private let lock = NSLock()
  private var activeContext: LAContext?
  private var activeGeneration: UInt64 = 0

  func canEvaluateDeviceOwnerAuthentication() -> Bool {
    let context = LAContext()
    var error: NSError?
    return context.canEvaluatePolicy(.deviceOwnerAuthentication, error: &error)
  }

  func evaluateDeviceOwnerAuthentication(localizedReason: String) async -> JiveLocalAuthResult {
    let reason = localizedReason.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !reason.isEmpty else {
      return .failed("Missing verification reason")
    }

    let context = LAContext()
    context.touchIDAuthenticationAllowableReuseDuration = 0
    var policyError: NSError?
    guard context.canEvaluatePolicy(.deviceOwnerAuthentication, error: &policyError) else {
      return .policyUnavailable
    }

    let myToken: UInt64
    lock.lock()
    activeContext?.invalidate()
    activeGeneration &+= 1
    myToken = activeGeneration
    activeContext = context
    lock.unlock()

    return await withCheckedContinuation { continuation in
      let completionLock = NSLock()
      var hasResumed = false

      func finish(_ result: JiveLocalAuthResult) {
        completionLock.lock()
        guard !hasResumed else {
          completionLock.unlock()
          return
        }
        hasResumed = true
        completionLock.unlock()

        self.lock.lock()
        let isStillCurrent = (self.activeGeneration == myToken)
        if isStillCurrent && self.activeContext === context {
          self.activeContext = nil
        }
        self.lock.unlock()

        // A success arriving after cancellation/invalidation never counts as verified.
        if !isStillCurrent && result == .verified {
          continuation.resume(returning: .cancelled)
        } else {
          continuation.resume(returning: result)
        }
      }

      context.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: reason) { success, error in
        if success && error == nil {
          finish(.verified)
          return
        }
        finish(Self.mapError(error))
      }
    }
  }

  func invalidateActiveAuthentication() {
    lock.lock()
    activeGeneration &+= 1
    let context = activeContext
    activeContext = nil
    lock.unlock()
    context?.invalidate()
  }

  static func mapError(_ error: Error?) -> JiveLocalAuthResult {
    guard let error else {
      return .failed("Device owner authentication failed")
    }
    if let laError = error as? LAError {
      return mapCode(laError.code, description: laError.localizedDescription)
    }
    let nsError = error as NSError
    if nsError.domain == LAErrorDomain, let code = LAError.Code(rawValue: nsError.code) {
      return mapCode(code, description: nsError.localizedDescription)
    }
    return .failed(error.localizedDescription)
  }

  private static func mapCode(_ code: LAError.Code, description: String) -> JiveLocalAuthResult {
    switch code {
    case .userCancel, .appCancel, .systemCancel:
      return .cancelled
    case .passcodeNotSet:
      return .policyUnavailable
    default:
      return .failed(description)
    }
  }
}

/// Shared storage dependency for passkey ceremonies.
protocol JivePasskeyStore: AnyObject {
  func readOrgMasterKey() -> String?
  func readOrganizations() -> [JiveCachedOrganization]
  func readPasskeys() -> [JiveCachedPasskey]
  func savePasskey(_ passkey: JiveCachedPasskey)
}

/// Organization Convex passkey RPC dependency.
protocol JivePasskeyServer: AnyObject {
  func createPasskey(orgConvexUrl: String, sessionToken: String, rpId: String) async throws -> JiveOrgPasskeyResult
  func signPasskeyAssertion(
    orgConvexUrl: String,
    sessionToken: String,
    rpId: String,
    credentialId: String,
    signedBytes: Data
  ) async throws -> Data
}

/// Persists newly created passkey identities with the OS AutoFill store.
protocol JiveCredentialIdentityWriter: AnyObject {
  @available(iOS 17.0, macOS 14.0, *)
  func savePasskeyIdentity(_ identity: ASPasskeyCredentialIdentity) async
}

final class JiveSystemCredentialIdentityWriter: JiveCredentialIdentityWriter {
  @available(iOS 17.0, macOS 14.0, *)
  func savePasskeyIdentity(_ identity: ASPasskeyCredentialIdentity) async {
    try? await ASCredentialIdentityStore.shared.saveCredentialIdentities([identity])
  }
}

/// Typed failure for passkey verification and ceremonies, mapped cleanly to `ASExtensionError.Code`.
enum JiveCeremonyError: Error, Equatable, LocalizedError {
  case userInteractionRequired
  case userCanceled
  case verificationRequiredButUnavailable
  case authenticationFailed(String)
  case missingSession
  case passkeyNotOffered
  case serverFailed(String)

  var extensionErrorCode: ASExtensionError.Code {
    switch self {
    case .userInteractionRequired:
      return .userInteractionRequired
    case .userCanceled:
      return .userCanceled
    case .verificationRequiredButUnavailable, .authenticationFailed, .missingSession, .passkeyNotOffered, .serverFailed:
      return .failed
    }
  }

  /// True when the extension should immediately cancel the credential request with `extensionErrorCode`
  /// instead of remaining on the picker UI.
  var shouldCancelExtensionRequest: Bool {
    switch self {
    case .userInteractionRequired, .userCanceled, .verificationRequiredButUnavailable, .authenticationFailed:
      return true
    case .missingSession, .passkeyNotOffered, .serverFailed:
      return false
    }
  }

  var errorDescription: String? {
    switch self {
    case .userInteractionRequired:
      return "User verification requires the Jive prompt."
    case .userCanceled:
      return "Passkey verification was cancelled."
    case .verificationRequiredButUnavailable:
      return "This site requires Face ID, Touch ID, or a device passcode."
    case .authenticationFailed(let detail):
      return detail
    case .missingSession:
      return "Session expired. Sign in to the Jive app and try again."
    case .passkeyNotOffered:
      return "Jive has no passkey this site accepts."
    case .serverFailed(let detail):
      return detail
    }
  }
}

struct JiveRegistrationSession: Equatable {
  let rpId: String
  let clientDataHash: Data
  let userVerification: JiveUserVerification
  let hasSession: Bool
  let organizations: [JiveCachedOrganization]
}

struct JiveAssertionSession: Equatable {
  let rpId: String
  let clientDataHash: Data
  let acceptedCredentialIds: [Data]
  let userVerification: JiveUserVerification
  let hasSession: Bool
  let offers: [JivePasskeyOffer]
}

enum JivePreparationDecision<Prepared: Equatable>: Equatable {
  case cancel(ASExtensionError.Code)
  case ready(Prepared)
}
