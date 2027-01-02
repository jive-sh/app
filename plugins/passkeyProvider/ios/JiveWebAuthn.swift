import AuthenticationServices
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
/// Matches `src/passkeyProvider/webauthn.ts` and `modules/passkey-provider/android/.../JiveWebAuthn.kt` byte-for-byte,
/// setting the `UV` bit (`0x04`) only when OS user verification actually succeeded for the request.
enum JiveWebAuthn {
  /// User Present (`UP`, 0x01)
  static let flagUserPresent: UInt8 = 0x01
  /// User Verified (`UV`, 0x04)
  static let flagUserVerified: UInt8 = 0x04
  /// Attested Credential Data included (`AT`, 0x40)
  static let flagAttestedCredential: UInt8 = 0x40

  private static func flags(isUserVerified: Bool) -> UInt8 {
    isUserVerified ? (flagUserPresent | flagUserVerified) : flagUserPresent
  }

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

  static func buildAssertionAuthenticatorData(rpId: String, isUserVerified: Bool) -> Data {
    let rpIdHash = sha256(Data(rpId.utf8))
    return rpIdHash + Data([flags(isUserVerified: isUserVerified), 0, 0, 0, 0])
  }

  static func buildRegistrationAuthenticatorData(
    rpId: String,
    credentialId: Data,
    publicKeySpki: Data,
    isUserVerified: Bool
  ) throws -> Data {
    guard !credentialId.isEmpty, credentialId.count <= 1023 else {
      throw JiveWebAuthnError.invalidCredentialIdLength(credentialId.count)
    }
    let rpIdHash = sha256(Data(rpId.utf8))
    let cose = try coseP256FromSpki(publicKeySpki)
    var out = Data()
    out.append(rpIdHash)
    out.append(contentsOf: [flags(isUserVerified: isUserVerified) | flagAttestedCredential, 0, 0, 0, 0])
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

/// Coordinates user verification, passkey offer filtering, and WebAuthn ceremonies across every
/// `CredentialProviderViewController` entry point (silent QuickType assertion, interactive single-identity assertion,
/// interactive credential-list assertion, and interactive registration).
final class JivePasskeyCoordinator {
  let store: any JivePasskeyStore
  let server: any JivePasskeyServer
  let verifier: any JiveUserVerifier
  let identityWriter: any JiveCredentialIdentityWriter

  init(
    store: any JivePasskeyStore,
    server: any JivePasskeyServer,
    verifier: any JiveUserVerifier = JiveLocalAuthenticationVerifier(),
    identityWriter: any JiveCredentialIdentityWriter = JiveSystemCredentialIdentityWriter()
  ) {
    self.store = store
    self.server = server
    self.verifier = verifier
    self.identityWriter = identityWriter
  }

  func invalidateActiveAuthentication() {
    verifier.invalidateActiveAuthentication()
  }

  func verificationStep(for userVerification: JiveUserVerification) -> JiveVerificationStep {
    jiveVerificationStep(
      for: userVerification,
      canEvaluatePolicy: verifier.canEvaluateDeviceOwnerAuthentication()
    )
  }

  func offers(rpId: String, acceptedCredentialIds: [Data]) -> [JivePasskeyOffer] {
    jivePasskeyOffers(
      rpId: rpId,
      acceptedCredentialIds: Set(acceptedCredentialIds.map(JiveWebAuthn.base64UrlEncode)),
      passkeys: store.readPasskeys(),
      ownedOrganizations: store.readOrganizations()
    )
  }

  // MARK: - Silent Assertion (`provideCredentialWithoutUserInteraction`)

  @available(iOS 17.0, macOS 14.0, *)
  func provideCredentialWithoutUserInteraction(
    for credentialRequest: any ASCredentialRequest
  ) async -> Result<ASPasskeyAssertionCredential, JiveCeremonyError> {
    guard let passkeyRequest = credentialRequest as? ASPasskeyCredentialRequest,
          let identity = passkeyRequest.credentialIdentity as? ASPasskeyCredentialIdentity
    else {
      return .failure(.userInteractionRequired)
    }

    return await provideCredentialWithoutUserInteraction(
      rpId: identity.relyingPartyIdentifier,
      credentialIdData: identity.credentialID,
      recordIdentifier: identity.recordIdentifier,
      clientDataHash: passkeyRequest.clientDataHash,
      userHandle: identity.userHandle,
      userVerification: JiveUserVerification(preference: passkeyRequest.userVerificationPreference)
    )
  }

  @available(iOS 17.0, macOS 14.0, *)
  func provideCredentialWithoutUserInteraction(
    rpId: String,
    credentialIdData: Data,
    recordIdentifier: String?,
    clientDataHash: Data,
    userHandle: Data,
    userVerification: JiveUserVerification
  ) async -> Result<ASPasskeyAssertionCredential, JiveCeremonyError> {
    guard let orgMasterKey = store.readOrgMasterKey(),
          let offer = offers(rpId: rpId, acceptedCredentialIds: [credentialIdData])
            .first(where: { $0.passkey.recordIdentifier == recordIdentifier })
    else {
      return .failure(.userInteractionRequired)
    }

    switch verificationStep(for: userVerification) {
    case .refuse:
      // Device has no passcode and the website requires UV: refuse cleanly with zero signing.
      return .failure(.verificationRequiredButUnavailable)
    case .prompt:
      // User verification is required or preferred and available: tell the OS to open the extension UI
      // (`prepareInterfaceToProvideCredential`) so Face ID, Touch ID, or the device passcode can be presented.
      return .failure(.userInteractionRequired)
    case .proceedUnverified:
      let result = await performVerifiedAssertion(
        orgMasterKey: orgMasterKey,
        org: offer.organization,
        rpId: rpId,
        credentialId: offer.passkey.credentialId,
        clientDataHash: clientDataHash,
        userHandle: userHandle,
        userVerification: userVerification,
        isUserVerified: false
      )
      switch result {
      case .success(let credential):
        return .success(credential)
      case .failure(.serverFailed):
        return .failure(.userInteractionRequired)
      case .failure(let error):
        return .failure(error)
      }
    }
  }

  // MARK: - Interactive Registration (`prepareInterface(forPasskeyRegistration:)`)

  @available(iOS 17.0, macOS 14.0, *)
  func prepareRegistration(
    for registrationRequest: any ASCredentialRequest
  ) -> JivePreparationDecision<JiveRegistrationSession> {
    guard let passkeyRequest = registrationRequest as? ASPasskeyCredentialRequest,
          let identity = passkeyRequest.credentialIdentity as? ASPasskeyCredentialIdentity
    else {
      return .cancel(.failed)
    }

    return prepareRegistration(
      rpId: identity.relyingPartyIdentifier,
      clientDataHash: passkeyRequest.clientDataHash,
      userVerification: JiveUserVerification(preference: passkeyRequest.userVerificationPreference)
    )
  }

  func prepareRegistration(
    rpId: String,
    clientDataHash: Data,
    userVerification: JiveUserVerification
  ) -> JivePreparationDecision<JiveRegistrationSession> {
    if verificationStep(for: userVerification) == .refuse {
      return .cancel(.failed)
    }
    return .ready(
      JiveRegistrationSession(
        rpId: rpId,
        clientDataHash: clientDataHash,
        userVerification: userVerification,
        hasSession: store.readOrgMasterKey() != nil,
        organizations: store.readOrganizations()
      )
    )
  }

  @available(iOS 17.0, macOS 14.0, *)
  func completeRegistration(
    org: JiveCachedOrganization,
    rpId: String,
    clientDataHash: Data,
    userVerification: JiveUserVerification
  ) async -> Result<ASPasskeyRegistrationCredential, JiveCeremonyError> {
    guard let orgMasterKey = store.readOrgMasterKey() else {
      return .failure(.missingSession)
    }

    let verification = await verifyForInteractiveCeremony(
      userVerification: userVerification,
      localizedReason: "Verify to create a passkey for \(rpId)"
    )
    let isUserVerified: Bool
    switch verification {
    case .success(let verified):
      isUserVerified = verified
    case .failure(let error):
      return .failure(error)
    }

    return await performVerifiedRegistration(
      orgMasterKey: orgMasterKey,
      org: org,
      rpId: rpId,
      clientDataHash: clientDataHash,
      userVerification: userVerification,
      isUserVerified: isUserVerified
    )
  }

  // MARK: - Interactive Assertion (`prepareInterfaceToProvideCredential` & `prepareCredentialList`)

  @available(iOS 17.0, macOS 14.0, *)
  func prepareAssertion(
    for credentialRequest: any ASCredentialRequest
  ) -> JivePreparationDecision<JiveAssertionSession> {
    guard let passkeyRequest = credentialRequest as? ASPasskeyCredentialRequest,
          let identity = passkeyRequest.credentialIdentity as? ASPasskeyCredentialIdentity
    else {
      return .cancel(.failed)
    }

    return prepareAssertionList(
      rpId: identity.relyingPartyIdentifier,
      clientDataHash: passkeyRequest.clientDataHash,
      acceptedCredentialIds: [identity.credentialID],
      userVerification: JiveUserVerification(preference: passkeyRequest.userVerificationPreference)
    )
  }

  @available(iOS 17.0, macOS 14.0, *)
  func prepareCredentialList(
    requestParameters: ASPasskeyCredentialRequestParameters
  ) -> JivePreparationDecision<JiveAssertionSession> {
    prepareAssertionList(
      rpId: requestParameters.relyingPartyIdentifier,
      clientDataHash: requestParameters.clientDataHash,
      acceptedCredentialIds: requestParameters.allowedCredentials,
      userVerification: JiveUserVerification(preference: requestParameters.userVerificationPreference)
    )
  }

  func prepareAssertionList(
    rpId: String,
    clientDataHash: Data,
    acceptedCredentialIds: [Data],
    userVerification: JiveUserVerification
  ) -> JivePreparationDecision<JiveAssertionSession> {
    if verificationStep(for: userVerification) == .refuse {
      return .cancel(.failed)
    }
    let hasSession = store.readOrgMasterKey() != nil
    let matchedOffers = hasSession ? offers(rpId: rpId, acceptedCredentialIds: acceptedCredentialIds) : []
    return .ready(
      JiveAssertionSession(
        rpId: rpId,
        clientDataHash: clientDataHash,
        acceptedCredentialIds: acceptedCredentialIds,
        userVerification: userVerification,
        hasSession: hasSession,
        offers: matchedOffers
      )
    )
  }

  @available(iOS 17.0, macOS 14.0, *)
  func completeAssertion(
    org: JiveCachedOrganization,
    passkey: JiveCachedPasskey,
    rpId: String,
    acceptedCredentialIds: [Data],
    clientDataHash: Data,
    userHandle: Data,
    userVerification: JiveUserVerification
  ) async -> Result<ASPasskeyAssertionCredential, JiveCeremonyError> {
    guard let orgMasterKey = store.readOrgMasterKey() else {
      return .failure(.missingSession)
    }
    // Re-check passkey offer rules before prompting or signing (defense in depth).
    let allowed = offers(rpId: rpId, acceptedCredentialIds: acceptedCredentialIds)
      .contains { $0.organization.name == org.name && $0.passkey.credentialId == passkey.credentialId }
    guard allowed else {
      return .failure(.passkeyNotOffered)
    }

    let verification = await verifyForInteractiveCeremony(
      userVerification: userVerification,
      localizedReason: "Verify to sign in to \(rpId)"
    )
    let isUserVerified: Bool
    switch verification {
    case .success(let verified):
      isUserVerified = verified
    case .failure(let error):
      return .failure(error)
    }

    return await performVerifiedAssertion(
      orgMasterKey: orgMasterKey,
      org: org,
      rpId: rpId,
      credentialId: passkey.credentialId,
      clientDataHash: clientDataHash,
      userHandle: userHandle,
      userVerification: userVerification,
      isUserVerified: isUserVerified
    )
  }

  // MARK: - Internal Verification & Ceremonies

  func verifyForInteractiveCeremony(
    userVerification: JiveUserVerification,
    localizedReason: String
  ) async -> Result<Bool, JiveCeremonyError> {
    switch verificationStep(for: userVerification) {
    case .refuse:
      return .failure(.verificationRequiredButUnavailable)
    case .proceedUnverified:
      return .success(false)
    case .prompt:
      let outcome = await verifier.evaluateDeviceOwnerAuthentication(localizedReason: localizedReason)
      switch outcome {
      case .verified:
        return .success(true)
      case .cancelled:
        return .failure(.userCanceled)
      case .policyUnavailable:
        return .failure(.verificationRequiredButUnavailable)
      case .failed(let detail):
        return .failure(.authenticationFailed(detail))
      }
    }
  }

  @available(iOS 17.0, macOS 14.0, *)
  func performVerifiedRegistration(
    orgMasterKey: String,
    org: JiveCachedOrganization,
    rpId: String,
    clientDataHash: Data,
    userVerification: JiveUserVerification,
    isUserVerified: Bool
  ) async -> Result<ASPasskeyRegistrationCredential, JiveCeremonyError> {
    guard !(userVerification == .required && !isUserVerified) else {
      return .failure(.verificationRequiredButUnavailable)
    }

    do {
      let sessionToken = try JiveWebAuthn.orgSessionToken(orgMasterKey: orgMasterKey, organization: org.name)
      let created = try await server.createPasskey(
        orgConvexUrl: org.convexUrl,
        sessionToken: sessionToken,
        rpId: rpId
      )
      let credentialIdData = try JiveWebAuthn.base64UrlDecode(created.credentialId)
      let spkiData = try JiveWebAuthn.base64UrlDecode(created.publicKeySpki)
      let authData = try JiveWebAuthn.buildRegistrationAuthenticatorData(
        rpId: rpId,
        credentialId: credentialIdData,
        publicKeySpki: spkiData,
        isUserVerified: isUserVerified
      )
      let attestationObject = JiveWebAuthn.buildAttestationObject(authenticatorData: authData)

      let userHandle = JiveWebAuthn.organizationUserHandle(org.name)
      let recordIdentifier = "\(org.name):\(created.credentialId)"
      let cached = JiveCachedPasskey(
        organization: org.name,
        displayName: org.displayName,
        rpId: rpId.lowercased(),
        credentialId: created.credentialId,
        publicKeySpki: created.publicKeySpki,
        userHandle: JiveWebAuthn.base64UrlEncode(userHandle),
        recordIdentifier: recordIdentifier
      )
      store.savePasskey(cached)

      let identity = ASPasskeyCredentialIdentity(
        relyingPartyIdentifier: rpId.lowercased(),
        userName: org.displayName,
        credentialID: credentialIdData,
        userHandle: userHandle,
        recordIdentifier: recordIdentifier
      )
      await identityWriter.savePasskeyIdentity(identity)

      let credential = ASPasskeyRegistrationCredential(
        relyingParty: rpId,
        clientDataHash: clientDataHash,
        credentialID: credentialIdData,
        attestationObject: attestationObject
      )
      return .success(credential)
    } catch {
      return .failure(.serverFailed(error.localizedDescription))
    }
  }

  @available(iOS 17.0, macOS 14.0, *)
  func performVerifiedAssertion(
    orgMasterKey: String,
    org: JiveCachedOrganization,
    rpId: String,
    credentialId: String,
    clientDataHash: Data,
    userHandle: Data,
    userVerification: JiveUserVerification,
    isUserVerified: Bool
  ) async -> Result<ASPasskeyAssertionCredential, JiveCeremonyError> {
    guard !(userVerification == .required && !isUserVerified) else {
      return .failure(.verificationRequiredButUnavailable)
    }

    do {
      let authData = JiveWebAuthn.buildAssertionAuthenticatorData(rpId: rpId, isUserVerified: isUserVerified)
      let signedBytes = authData + clientDataHash
      let sessionToken = try JiveWebAuthn.orgSessionToken(orgMasterKey: orgMasterKey, organization: org.name)
      let rawSignature = try await server.signPasskeyAssertion(
        orgConvexUrl: org.convexUrl,
        sessionToken: sessionToken,
        rpId: rpId,
        credentialId: credentialId,
        signedBytes: signedBytes
      )
      let derSignature = try JiveWebAuthn.rawEcdsaToDer(rawSignature)
      let credentialIdData = try JiveWebAuthn.base64UrlDecode(credentialId)

      let credential = ASPasskeyAssertionCredential(
        userHandle: userHandle,
        relyingParty: rpId,
        signature: derSignature,
        clientDataHash: clientDataHash,
        authenticatorData: authData,
        credentialID: credentialIdData
      )
      return .success(credential)
    } catch {
      return .failure(.serverFailed(error.localizedDescription))
    }
  }
}
