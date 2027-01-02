import AuthenticationServices
import CryptoKit
import Foundation
import LocalAuthentication

var failed = 0

func check(_ condition: Bool, _ name: String, detail: String = "") {
  if !condition { failed += 1 }
  print(condition ? "ok" : "FAILED", name, condition || detail.isEmpty ? "" : "— \(detail)")
}

func runAsync<T>(_ operation: @escaping () async -> T) -> T {
  let semaphore = DispatchSemaphore(value: 0)
  var output: T!
  Task {
    output = await operation()
    semaphore.signal()
  }
  semaphore.wait()
  return output
}

/// Extracts the `authData` byte string from a `fmt: "none"` CBOR attestation object built by `JiveWebAuthn.buildAttestationObject`.
func extractAuthData(from attestationObject: Data) -> Data? {
  // Expected prefix: 0xa3, text("fmt"), text("none"), text("attStmt"), 0xa0, text("authData"), bytes(authData)
  let marker = Data([0x68]) + Data("authData".utf8)
  guard let range = attestationObject.range(of: marker) else { return nil }
  let lengthStart = range.upperBound
  guard lengthStart < attestationObject.endIndex else { return nil }
  let initial = attestationObject[lengthStart]
  let major = initial >> 5
  guard major == 2 else { return nil }
  let additional = initial & 0x1f
  let payloadStart: Data.Index
  let length: Int
  if additional < 24 {
    length = Int(additional)
    payloadStart = attestationObject.index(after: lengthStart)
  } else if additional == 24 {
    guard attestationObject.distance(from: lengthStart, to: attestationObject.endIndex) >= 2 else { return nil }
    length = Int(attestationObject[attestationObject.index(after: lengthStart)])
    payloadStart = attestationObject.index(lengthStart, offsetBy: 2)
  } else if additional == 25 {
    guard attestationObject.distance(from: lengthStart, to: attestationObject.endIndex) >= 3 else { return nil }
    let hi = Int(attestationObject[attestationObject.index(after: lengthStart)])
    let lo = Int(attestationObject[attestationObject.index(lengthStart, offsetBy: 2)])
    length = (hi << 8) | lo
    payloadStart = attestationObject.index(lengthStart, offsetBy: 3)
  } else {
    return nil
  }
  guard attestationObject.distance(from: payloadStart, to: attestationObject.endIndex) >= length else { return nil }
  return Data(attestationObject[payloadStart..<attestationObject.index(payloadStart, offsetBy: length)])
}

// MARK: - 1. Existing Organization Session & Passkey Offer Tests

// The same synthetic session as src/convex/orgSessionToken.test.ts and PasskeyCeremonyTest.kt.
let testOrgMasterKey = "wok5IeT3wvAYmiM5Rco3pIvGa4d0tDiyUz4uDEVlpbM"
let derived = try JiveWebAuthn.orgSessionToken(orgMasterKey: testOrgMasterKey, organization: "acme")
check(
  derived == "jive_org_XEmyoEzpgAojbDI2BtW1bmtaVHPMuHRtZhVXKREp4uk",
  "organization session derivation matches JavaScript",
  detail: "got \(derived)"
)

func makePasskey(_ organization: String, _ rpId: String, _ credentialId: String) -> JiveCachedPasskey {
  JiveCachedPasskey(
    organization: organization,
    displayName: "Jive (\(organization))",
    rpId: rpId,
    credentialId: credentialId,
    publicKeySpki: "",
    userHandle: JiveWebAuthn.base64UrlEncode(JiveWebAuthn.organizationUserHandle(organization)),
    recordIdentifier: "\(organization):\(credentialId)"
  )
}

let cached = [
  makePasskey("acme", "npmjs.com", "npm-acme"),
  makePasskey("beta", "npmjs.com", "npm-beta"),
  makePasskey("acme", "github.com", "github-acme"),
  makePasskey("not-owned", "npmjs.com", "npm-other"),
]
let owned = ["acme", "beta"].map { JiveCachedOrganization(name: $0, convexUrl: "https://\($0).example") }

struct OfferCase {
  let name: String
  let rpId: String
  let accepted: Set<String>
  let offered: [String]
}
let offerCases = [
  OfferCase(name: "a site that lists credentials Jive doesn't have is offered nothing", rpId: "npmjs.com", accepted: ["somebody-elses"], offered: []),
  OfferCase(name: "a site that lists one of them is offered exactly that one", rpId: "npmjs.com", accepted: ["somebody-elses", "npm-beta"], offered: ["npm-beta"]),
  OfferCase(name: "a site that lists none is offered what it has in owned organizations", rpId: "NPMJS.com", accepted: [], offered: ["npm-acme", "npm-beta"]),
  OfferCase(name: "a passkey of an organization the account doesn't own is not offered", rpId: "npmjs.com", accepted: ["npm-other"], offered: []),
  OfferCase(name: "another site is offered nothing", rpId: "example.com", accepted: [], offered: []),
]
for one in offerCases {
  let offered = jivePasskeyOffers(rpId: one.rpId, acceptedCredentialIds: one.accepted, passkeys: cached, ownedOrganizations: owned)
    .map { $0.passkey.credentialId }
  check(offered == one.offered, one.name, detail: "offered \(offered)")
}

// MARK: - 2. User Verification Preference & Policy Step Matrix

check(JiveUserVerification(rawPreference: "required") == .required, "parses 'required'")
check(JiveUserVerification(rawPreference: "preferred") == .preferred, "parses 'preferred'")
check(JiveUserVerification(rawPreference: "discouraged") == .discouraged, "parses 'discouraged'")
for unknown in [nil, "", "Required", "REQUIRED", "none", "unknown"] {
  check(
    JiveUserVerification(rawPreference: unknown) == .preferred,
    "missing or unknown userVerification (\(unknown ?? "nil")) defaults to preferred"
  )
}

check(
  jiveVerificationStep(for: .required, canEvaluatePolicy: true) == .prompt
    && jiveVerificationStep(for: .preferred, canEvaluatePolicy: true) == .prompt
    && jiveVerificationStep(for: .discouraged, canEvaluatePolicy: true) == .proceedUnverified,
  "device with passcode prompts for required/preferred and skips for discouraged"
)
check(
  jiveVerificationStep(for: .required, canEvaluatePolicy: false) == .refuse
    && jiveVerificationStep(for: .preferred, canEvaluatePolicy: false) == .proceedUnverified
    && jiveVerificationStep(for: .discouraged, canEvaluatePolicy: false) == .proceedUnverified,
  "device without passcode refuses required and proceeds unverified for preferred/discouraged"
)

// MARK: - 3. LAError Mapping

check(JiveLocalAuthenticationVerifier.mapError(LAError(.userCancel)) == .cancelled, "LAError.userCancel maps to .cancelled")
check(JiveLocalAuthenticationVerifier.mapError(LAError(.appCancel)) == .cancelled, "LAError.appCancel maps to .cancelled")
check(JiveLocalAuthenticationVerifier.mapError(LAError(.systemCancel)) == .cancelled, "LAError.systemCancel maps to .cancelled")
check(JiveLocalAuthenticationVerifier.mapError(LAError(.passcodeNotSet)) == .policyUnavailable, "LAError.passcodeNotSet maps to .policyUnavailable")
if case .failed = JiveLocalAuthenticationVerifier.mapError(LAError(.authenticationFailed)) {
  check(true, "LAError.authenticationFailed maps to .failed")
} else {
  check(false, "LAError.authenticationFailed maps to .failed")
}

// MARK: - 4. WebAuthn AuthenticatorData UV Flag Invariants

let signingKey = P256.Signing.PrivateKey()
let publicKeySpki = signingKey.publicKey.derRepresentation
let sampleCredId = Data("cred-id-bytes-1234".utf8)

let verifiedAssertAuth = JiveWebAuthn.buildAssertionAuthenticatorData(rpId: "npmjs.com", isUserVerified: true)
let unverifiedAssertAuth = JiveWebAuthn.buildAssertionAuthenticatorData(rpId: "npmjs.com", isUserVerified: false)
check(verifiedAssertAuth[32] == 0x05, "assertion authData sets UP|UV (0x05) when verified", detail: String(format: "0x%02x", verifiedAssertAuth[32]))
check(unverifiedAssertAuth[32] == 0x01, "assertion authData sets UP only (0x01) when unverified", detail: String(format: "0x%02x", unverifiedAssertAuth[32]))

let verifiedRegAuth = try JiveWebAuthn.buildRegistrationAuthenticatorData(
  rpId: "npmjs.com", credentialId: sampleCredId, publicKeySpki: publicKeySpki, isUserVerified: true
)
let unverifiedRegAuth = try JiveWebAuthn.buildRegistrationAuthenticatorData(
  rpId: "npmjs.com", credentialId: sampleCredId, publicKeySpki: publicKeySpki, isUserVerified: false
)
check(verifiedRegAuth[32] == 0x45, "registration authData sets UP|UV|AT (0x45) when verified", detail: String(format: "0x%02x", verifiedRegAuth[32]))
check(unverifiedRegAuth[32] == 0x41, "registration authData sets UP|AT only (0x41) when unverified", detail: String(format: "0x%02x", unverifiedRegAuth[32]))

// MARK: - 5. Test Doubles for Coordinator End-to-End Tests

final class FakeStore: JivePasskeyStore {
  var orgMasterKey: String?
  var organizations: [JiveCachedOrganization]
  var passkeys: [JiveCachedPasskey]
  var savedPasskeys: [JiveCachedPasskey] = []

  init(orgMasterKey: String?, organizations: [JiveCachedOrganization], passkeys: [JiveCachedPasskey]) {
    self.orgMasterKey = orgMasterKey
    self.organizations = organizations
    self.passkeys = passkeys
  }

  func readOrgMasterKey() -> String? { orgMasterKey }
  func readOrganizations() -> [JiveCachedOrganization] { organizations }
  func readPasskeys() -> [JiveCachedPasskey] { passkeys }
  func savePasskey(_ passkey: JiveCachedPasskey) {
    savedPasskeys.append(passkey)
    passkeys.append(passkey)
  }
}

final class FakeVerifier: JiveUserVerifier {
  var canEvaluate: Bool
  var nextResult: JiveLocalAuthResult
  var promptReasons: [String] = []
  var invalidationCount = 0
  let log: (String) -> Void

  init(canEvaluate: Bool, nextResult: JiveLocalAuthResult, log: @escaping (String) -> Void = { _ in }) {
    self.canEvaluate = canEvaluate
    self.nextResult = nextResult
    self.log = log
  }

  func canEvaluateDeviceOwnerAuthentication() -> Bool {
    canEvaluate
  }

  func evaluateDeviceOwnerAuthentication(localizedReason: String) async -> JiveLocalAuthResult {
    promptReasons.append(localizedReason)
    log("verify:\(localizedReason)")
    return nextResult
  }

  func invalidateActiveAuthentication() {
    invalidationCount += 1
  }
}

final class FakeServer: JivePasskeyServer {
  let key = P256.Signing.PrivateKey()
  let createdCredentialId = JiveWebAuthn.base64UrlEncode(Data("new-passkey-id".utf8))
  var createCalls = 0
  var signCalls = 0
  var receivedTokens: [String] = []
  let log: (String) -> Void

  init(log: @escaping (String) -> Void = { _ in }) {
    self.log = log
  }

  func createPasskey(orgConvexUrl: String, sessionToken: String, rpId: String) async throws -> JiveOrgPasskeyResult {
    createCalls += 1
    receivedTokens.append(sessionToken)
    log("server:createPasskey:\(rpId)")
    return JiveOrgPasskeyResult(
      credentialId: createdCredentialId,
      publicKeySpki: JiveWebAuthn.base64UrlEncode(key.publicKey.derRepresentation),
      rpId: rpId
    )
  }

  func signPasskeyAssertion(
    orgConvexUrl: String,
    sessionToken: String,
    rpId: String,
    credentialId: String,
    signedBytes: Data
  ) async throws -> Data {
    signCalls += 1
    receivedTokens.append(sessionToken)
    log("server:signPasskeyAssertion:\(rpId):\(credentialId)")
    return try key.signature(for: signedBytes).rawRepresentation
  }
}

final class FakeIdentityWriter: JiveCredentialIdentityWriter {
  var savedCount = 0

  @available(iOS 17.0, macOS 14.0, *)
  func savePasskeyIdentity(_ identity: ASPasskeyCredentialIdentity) async {
    savedCount += 1
  }
}

// MARK: - 6. Coordinator Tests Covering Every Entry Point

if #available(macOS 14.0, *) {
  let acme = JiveCachedOrganization(name: "acme", convexUrl: "https://acme.example")
  let credIdRaw = Data("npm-acme-credential-id".utf8)
  let credIdB64 = JiveWebAuthn.base64UrlEncode(credIdRaw)
  let savedAcmePasskey = makePasskey("acme", "npmjs.com", credIdB64)
  let clientDataHash = JiveWebAuthn.sha256(Data("{\"type\":\"webauthn.get\",\"challenge\":\"abc\"}".utf8))
  let userHandle = JiveWebAuthn.organizationUserHandle("acme")

  func makeCoordinator(
    canEvaluate: Bool = true,
    authResult: JiveLocalAuthResult = .verified,
    hasSession: Bool = true,
    passkeys: [JiveCachedPasskey] = [savedAcmePasskey]
  ) -> (JivePasskeyCoordinator, FakeStore, FakeServer, FakeVerifier, FakeIdentityWriter, () -> [String]) {
    var events: [String] = []
    let store = FakeStore(
      orgMasterKey: hasSession ? testOrgMasterKey : nil,
      organizations: [acme],
      passkeys: passkeys
    )
    let server = FakeServer(log: { events.append($0) })
    let verifier = FakeVerifier(canEvaluate: canEvaluate, nextResult: authResult, log: { events.append($0) })
    let writer = FakeIdentityWriter()
    let coordinator = JivePasskeyCoordinator(store: store, server: server, verifier: verifier, identityWriter: writer)
    return (coordinator, store, server, verifier, writer, { events })
  }

  func makeRequest(
    rpId: String = "npmjs.com",
    credentialId: Data = credIdRaw,
    recordIdentifier: String = "acme:\(credIdB64)",
    preference: ASAuthorizationPublicKeyCredentialUserVerificationPreference
  ) -> ASPasskeyCredentialRequest {
    let identity = ASPasskeyCredentialIdentity(
      relyingPartyIdentifier: rpId,
      userName: acme.displayName,
      credentialID: credentialId,
      userHandle: userHandle,
      recordIdentifier: recordIdentifier
    )
    return ASPasskeyCredentialRequest(
      credentialIdentity: identity,
      clientDataHash: clientDataHash,
      userVerificationPreference: preference,
      supportedAlgorithms: [NSNumber(value: -7)]
    )
  }

  // --- 6a. ASAuthorizationPublicKeyCredentialUserVerificationPreference mapping ---
  check(JiveUserVerification(preference: .required) == .required, "AS preference .required maps to .required")
  check(JiveUserVerification(preference: .preferred) == .preferred, "AS preference .preferred maps to .preferred")
  check(JiveUserVerification(preference: .discouraged) == .discouraged, "AS preference .discouraged maps to .discouraged")
  check(
    JiveUserVerification(preference: ASAuthorizationPublicKeyCredentialUserVerificationPreference(rawValue: "")) == .preferred,
    "AS preference with empty rawValue defaults to .preferred"
  )

  // --- 6b. Interactive Registration Entry Point ---
  do {
    let (coord, store, server, verifier, writer, events) = makeCoordinator(canEvaluate: true, authResult: .verified)
    let req = makeRequest(preference: .required)
    let prep = coord.prepareRegistration(for: req)
    if case .ready(let session) = prep {
      check(session.userVerification == .required, "prepareRegistration carries .required userVerification")
    } else {
      check(false, "prepareRegistration should be .ready when passcode is set")
    }
    let result = runAsync {
      await coord.completeRegistration(org: acme, rpId: "npmjs.com", clientDataHash: clientDataHash, userVerification: .required)
    }
    switch result {
    case .success(let cred):
      let authData = extractAuthData(from: cred.attestationObject)
      check(authData != nil && authData![32] == 0x45, "registration with verified UV sets UV bit (0x45)")
      check(events() == ["verify:Verify to create a passkey for npmjs.com", "server:createPasskey:npmjs.com"], "registration verifies BEFORE calling server", detail: "\(events())")
      check(store.savedPasskeys.count == 1 && writer.savedCount == 1, "registration saves passkey and OS identity on success")
    case .failure(let err):
      check(false, "registration with verified UV should succeed", detail: "\(err)")
    }
  }

  do {
    let (coord, _, server, verifier, _, events) = makeCoordinator(canEvaluate: true, authResult: .verified)
    let result = runAsync {
      await coord.completeRegistration(org: acme, rpId: "npmjs.com", clientDataHash: clientDataHash, userVerification: .preferred)
    }
    if case .success(let cred) = result, let authData = extractAuthData(from: cred.attestationObject) {
      check(authData[32] == 0x45 && verifier.promptReasons.count == 1 && server.createCalls == 1, "registration with preferred UV prompts and sets UV bit (0x45)")
      check(events().first?.hasPrefix("verify:") == true, "preferred registration verifies before server call")
    } else {
      check(false, "registration with preferred UV should succeed")
    }
  }

  do {
    let (coord, _, server, verifier, _, _) = makeCoordinator(canEvaluate: true, authResult: .verified)
    let result = runAsync {
      await coord.completeRegistration(org: acme, rpId: "npmjs.com", clientDataHash: clientDataHash, userVerification: .discouraged)
    }
    if case .success(let cred) = result, let authData = extractAuthData(from: cred.attestationObject) {
      check(verifier.promptReasons.isEmpty && server.createCalls == 1 && authData[32] == 0x41, "registration with discouraged UV does not prompt and leaves UV bit clear (0x41)")
    } else {
      check(false, "registration with discouraged UV should succeed")
    }
  }

  do {
    let (coord, _, server, verifier, _, _) = makeCoordinator(canEvaluate: false, authResult: .policyUnavailable)
    let result = runAsync {
      await coord.completeRegistration(org: acme, rpId: "npmjs.com", clientDataHash: clientDataHash, userVerification: .preferred)
    }
    if case .success(let cred) = result, let authData = extractAuthData(from: cred.attestationObject) {
      check(verifier.promptReasons.isEmpty && server.createCalls == 1 && authData[32] == 0x41, "registration with preferred UV and no passcode succeeds without UV bit (0x41)")
    } else {
      check(false, "registration with preferred UV and no passcode should proceed unverified")
    }
  }

  do {
    let (coord, store, server, verifier, writer, _) = makeCoordinator(canEvaluate: false, authResult: .policyUnavailable)
    let prep = coord.prepareRegistration(for: makeRequest(preference: .required))
    check(prep == .cancel(.failed), "prepareRegistration refuses required UV on device with no passcode")
    let result = runAsync {
      await coord.completeRegistration(org: acme, rpId: "npmjs.com", clientDataHash: clientDataHash, userVerification: .required)
    }
    check(
      result == .failure(.verificationRequiredButUnavailable)
        && verifier.promptReasons.isEmpty
        && server.createCalls == 0
        && store.savedPasskeys.isEmpty
        && writer.savedCount == 0,
      "completeRegistration refuses required UV on device with no passcode and creates nothing"
    )
  }

  do {
    let (coord, store, server, verifier, writer, _) = makeCoordinator(canEvaluate: true, authResult: .cancelled)
    let result = runAsync {
      await coord.completeRegistration(org: acme, rpId: "npmjs.com", clientDataHash: clientDataHash, userVerification: .required)
    }
    if case .failure(let err) = result {
      check(
        err == .userCanceled
          && err.extensionErrorCode == .userCanceled
          && err.shouldCancelExtensionRequest
          && verifier.promptReasons.count == 1
          && server.createCalls == 0
          && store.savedPasskeys.isEmpty
          && writer.savedCount == 0,
        "registration user cancel aborts with ASExtensionError.userCanceled and zero server/store writes"
      )
    } else {
      check(false, "registration user cancel must fail")
    }
  }

  do {
    let (coord, store, server, verifier, writer, _) = makeCoordinator(canEvaluate: true, authResult: .failed("Biometry lockout"))
    let result = runAsync {
      await coord.completeRegistration(org: acme, rpId: "npmjs.com", clientDataHash: clientDataHash, userVerification: .preferred)
    }
    if case .failure(let err) = result {
      check(
        err == .authenticationFailed("Biometry lockout")
          && err.extensionErrorCode == .failed
          && err.shouldCancelExtensionRequest
          && verifier.promptReasons.count == 1
          && server.createCalls == 0
          && store.savedPasskeys.isEmpty
          && writer.savedCount == 0,
        "registration auth failure aborts with ASExtensionError.failed and zero server/store writes"
      )
    } else {
      check(false, "registration auth failure must fail")
    }
  }

  do {
    let (coord, store, server, _, writer, _) = makeCoordinator(canEvaluate: true, authResult: .policyUnavailable)
    let result = runAsync {
      await coord.completeRegistration(org: acme, rpId: "npmjs.com", clientDataHash: clientDataHash, userVerification: .preferred)
    }
    check(
      result == .failure(.verificationRequiredButUnavailable)
        && server.createCalls == 0
        && store.savedPasskeys.isEmpty
        && writer.savedCount == 0,
      "registration policy unavailable mid-prompt fails closed with zero creation"
    )
  }

  // Defense-in-depth: performVerifiedRegistration never allows required + unverified
  do {
    let (coord, _, server, _, _, _) = makeCoordinator()
    let result = runAsync {
      await coord.performVerifiedRegistration(
        orgMasterKey: testOrgMasterKey,
        org: acme,
        rpId: "npmjs.com",
        clientDataHash: clientDataHash,
        userVerification: .required,
        isUserVerified: false
      )
    }
    check(result == .failure(.verificationRequiredButUnavailable) && server.createCalls == 0, "defense-in-depth refuses unverified registration when required")
  }

  // --- 6c. Interactive Single-Identity Assertion Entry Point (`prepareInterfaceToProvideCredential`) ---
  do {
    let (coord, _, server, verifier, _, events) = makeCoordinator(canEvaluate: true, authResult: .verified)
    let prep = coord.prepareAssertion(for: makeRequest(preference: .required))
    if case .ready(let session) = prep {
      check(session.userVerification == .required && session.offers.count == 1, "prepareAssertion prepares matching offer with .required UV")
    } else {
      check(false, "prepareAssertion should be .ready")
    }
    let result = runAsync {
      await coord.completeAssertion(
        org: acme,
        passkey: savedAcmePasskey,
        rpId: "npmjs.com",
        acceptedCredentialIds: [credIdRaw],
        clientDataHash: clientDataHash,
        userHandle: userHandle,
        userVerification: .required
      )
    }
    switch result {
    case .success(let cred):
      let sig = try? P256.Signing.ECDSASignature(derRepresentation: cred.signature)
      let validSig = sig.map { server.key.publicKey.isValidSignature($0, for: cred.authenticatorData + clientDataHash) } ?? false
      check(cred.authenticatorData[32] == 0x05 && validSig, "interactive verified assertion sets UV bit (0x05) and produces valid P-256 DER signature")
      check(events() == ["verify:Verify to sign in to npmjs.com", "server:signPasskeyAssertion:npmjs.com:\(credIdB64)"], "assertion verifies BEFORE signing", detail: "\(events())")
      check(verifier.promptReasons.count == 1 && server.signCalls == 1, "interactive verified assertion prompts once and signs once")
    case .failure(let err):
      check(false, "interactive verified assertion should succeed", detail: "\(err)")
    }
  }

  do {
    let (coord, _, server, verifier, _, _) = makeCoordinator(canEvaluate: true, authResult: .verified)
    let result = runAsync {
      await coord.completeAssertion(
        org: acme,
        passkey: savedAcmePasskey,
        rpId: "npmjs.com",
        acceptedCredentialIds: [credIdRaw],
        clientDataHash: clientDataHash,
        userHandle: userHandle,
        userVerification: .discouraged
      )
    }
    if case .success(let cred) = result {
      let sig = try? P256.Signing.ECDSASignature(derRepresentation: cred.signature)
      let validSig = sig.map { server.key.publicKey.isValidSignature($0, for: cred.authenticatorData + clientDataHash) } ?? false
      check(verifier.promptReasons.isEmpty && server.signCalls == 1 && cred.authenticatorData[32] == 0x01 && validSig, "interactive discouraged assertion skips prompt, clears UV bit (0x01), and signs validly")
    } else {
      check(false, "interactive discouraged assertion should succeed")
    }
  }

  do {
    let (coord, _, server, verifier, _, _) = makeCoordinator(canEvaluate: false, authResult: .policyUnavailable)
    let prep = coord.prepareAssertion(for: makeRequest(preference: .required))
    check(prep == .cancel(.failed), "prepareAssertion refuses required UV on device with no passcode")
    let result = runAsync {
      await coord.completeAssertion(
        org: acme,
        passkey: savedAcmePasskey,
        rpId: "npmjs.com",
        acceptedCredentialIds: [credIdRaw],
        clientDataHash: clientDataHash,
        userHandle: userHandle,
        userVerification: .required
      )
    }
    check(result == .failure(.verificationRequiredButUnavailable) && verifier.promptReasons.isEmpty && server.signCalls == 0, "completeAssertion refuses required UV on device with no passcode and signs nothing")
  }

  do {
    let (coord, _, server, verifier, _, _) = makeCoordinator(canEvaluate: false, authResult: .policyUnavailable)
    let result = runAsync {
      await coord.completeAssertion(
        org: acme,
        passkey: savedAcmePasskey,
        rpId: "npmjs.com",
        acceptedCredentialIds: [credIdRaw],
        clientDataHash: clientDataHash,
        userHandle: userHandle,
        userVerification: .preferred
      )
    }
    if case .success(let cred) = result {
      check(verifier.promptReasons.isEmpty && server.signCalls == 1 && cred.authenticatorData[32] == 0x01, "interactive preferred assertion on device with no passcode proceeds with UV bit clear (0x01)")
    } else {
      check(false, "interactive preferred assertion without passcode should succeed unverified")
    }
  }

  do {
    let (coord, _, server, verifier, _, _) = makeCoordinator(canEvaluate: true, authResult: .cancelled)
    let result = runAsync {
      await coord.completeAssertion(
        org: acme,
        passkey: savedAcmePasskey,
        rpId: "npmjs.com",
        acceptedCredentialIds: [credIdRaw],
        clientDataHash: clientDataHash,
        userHandle: userHandle,
        userVerification: .required
      )
    }
    if case .failure(let err) = result {
      check(err == .userCanceled && err.extensionErrorCode == .userCanceled && verifier.promptReasons.count == 1 && server.signCalls == 0, "assertion user cancel aborts with ASExtensionError.userCanceled and zero signing")
    } else {
      check(false, "assertion user cancel must fail")
    }
  }

  do {
    let (coord, _, server, verifier, _, _) = makeCoordinator(canEvaluate: true, authResult: .failed("Auth failed"))
    let result = runAsync {
      await coord.completeAssertion(
        org: acme,
        passkey: savedAcmePasskey,
        rpId: "npmjs.com",
        acceptedCredentialIds: [credIdRaw],
        clientDataHash: clientDataHash,
        userHandle: userHandle,
        userVerification: .preferred
      )
    }
    if case .failure(let err) = result {
      check(err == .authenticationFailed("Auth failed") && err.extensionErrorCode == .failed && verifier.promptReasons.count == 1 && server.signCalls == 0, "assertion auth failure aborts with ASExtensionError.failed and zero signing")
    } else {
      check(false, "assertion auth failure must fail")
    }
  }

  do {
    let (coord, _, server, verifier, _, _) = makeCoordinator(canEvaluate: true, authResult: .verified)
    let result = runAsync {
      await coord.completeAssertion(
        org: acme,
        passkey: savedAcmePasskey,
        rpId: "npmjs.com",
        acceptedCredentialIds: [Data("other-credential".utf8)],
        clientDataHash: clientDataHash,
        userHandle: userHandle,
        userVerification: .required
      )
    }
    check(result == .failure(.passkeyNotOffered) && verifier.promptReasons.isEmpty && server.signCalls == 0, "unlisted passkey is rejected before prompting or signing")
  }

  // Defense-in-depth: performVerifiedAssertion never allows required + unverified
  do {
    let (coord, _, server, _, _, _) = makeCoordinator()
    let result = runAsync {
      await coord.performVerifiedAssertion(
        orgMasterKey: testOrgMasterKey,
        org: acme,
        rpId: "npmjs.com",
        credentialId: credIdB64,
        clientDataHash: clientDataHash,
        userHandle: userHandle,
        userVerification: .required,
        isUserVerified: false
      )
    }
    check(result == .failure(.verificationRequiredButUnavailable) && server.signCalls == 0, "defense-in-depth refuses unverified assertion when required")
  }

  // --- 6d. Interactive Credential-List Entry Point (`prepareCredentialList`) ---
  do {
    let (coord, _, server, _, _, _) = makeCoordinator(canEvaluate: false, authResult: .policyUnavailable)
    let prep = coord.prepareAssertionList(
      rpId: "npmjs.com",
      clientDataHash: clientDataHash,
      acceptedCredentialIds: [],
      userVerification: .required
    )
    check(prep == .cancel(.failed) && server.signCalls == 0, "prepareCredentialList refuses required UV on device with no passcode")
  }

  do {
    let (coord, _, server, verifier, _, events) = makeCoordinator(canEvaluate: true, authResult: .verified)
    let prep = coord.prepareAssertionList(
      rpId: "npmjs.com",
      clientDataHash: clientDataHash,
      acceptedCredentialIds: [],
      userVerification: .preferred
    )
    if case .ready(let session) = prep {
      check(session.offers.count == 1 && session.userVerification == .preferred, "prepareCredentialList prepares owned offers with userVerification")
      let chosen = session.offers[0]
      let result = runAsync {
        await coord.completeAssertion(
          org: chosen.organization,
          passkey: chosen.passkey,
          rpId: session.rpId,
          acceptedCredentialIds: session.acceptedCredentialIds,
          clientDataHash: session.clientDataHash,
          userHandle: userHandle,
          userVerification: session.userVerification
        )
      }
      if case .success(let cred) = result {
        check(cred.authenticatorData[32] == 0x05 && verifier.promptReasons.count == 1 && server.signCalls == 1 && events().first?.hasPrefix("verify:") == true, "credential-list assertion verifies before signing and sets UV bit (0x05)")
      } else {
        check(false, "credential-list assertion should succeed")
      }
    } else {
      check(false, "prepareCredentialList should be .ready")
    }
  }

  // --- 6e. Silent / QuickType / AutoFill Entry Point (`provideCredentialWithoutUserInteraction`) ---
  for pref in [
    ASAuthorizationPublicKeyCredentialUserVerificationPreference.required,
    .preferred,
    ASAuthorizationPublicKeyCredentialUserVerificationPreference(rawValue: ""),
  ] {
    let (coord, _, server, verifier, _, _) = makeCoordinator(canEvaluate: true, authResult: .verified)
    let result = runAsync {
      await coord.provideCredentialWithoutUserInteraction(for: makeRequest(preference: pref))
    }
    if case .failure(let err) = result {
      check(
        err == .userInteractionRequired
          && err.extensionErrorCode == .userInteractionRequired
          && verifier.promptReasons.isEmpty
          && server.signCalls == 0,
        "silent assertion with UV '\(pref.rawValue)' and passcode escalates to userInteractionRequired with zero signing"
      )
    } else {
      check(false, "silent assertion with UV '\(pref.rawValue)' must NOT sign silently without verification")
    }
  }

  do {
    let (coord, _, server, verifier, _, _) = makeCoordinator(canEvaluate: false, authResult: .policyUnavailable)
    let result = runAsync {
      await coord.provideCredentialWithoutUserInteraction(for: makeRequest(preference: .required))
    }
    if case .failure(let err) = result {
      check(
        err == .verificationRequiredButUnavailable
          && err.extensionErrorCode == .failed
          && verifier.promptReasons.isEmpty
          && server.signCalls == 0,
        "silent assertion with required UV and no passcode refuses with ASExtensionError.failed and zero signing"
      )
    } else {
      check(false, "silent assertion with required UV and no passcode must fail")
    }
  }

  for canEvaluate in [true, false] {
    let (coord, _, server, verifier, _, _) = makeCoordinator(canEvaluate: canEvaluate, authResult: .verified)
    let result = runAsync {
      await coord.provideCredentialWithoutUserInteraction(for: makeRequest(preference: .discouraged))
    }
    if case .success(let cred) = result {
      let sig = try? P256.Signing.ECDSASignature(derRepresentation: cred.signature)
      let validSig = sig.map { server.key.publicKey.isValidSignature($0, for: cred.authenticatorData + clientDataHash) } ?? false
      check(
        verifier.promptReasons.isEmpty && server.signCalls == 1 && cred.authenticatorData[32] == 0x01 && validSig,
        "silent assertion with discouraged UV (passcode=\(canEvaluate)) signs silently with UV bit clear (0x01)"
      )
    } else {
      check(false, "silent assertion with discouraged UV should succeed")
    }
  }

  do {
    let (coord, _, server, verifier, _, _) = makeCoordinator(canEvaluate: false, authResult: .policyUnavailable)
    let result = runAsync {
      await coord.provideCredentialWithoutUserInteraction(for: makeRequest(preference: .preferred))
    }
    if case .success(let cred) = result {
      check(
        verifier.promptReasons.isEmpty && server.signCalls == 1 && cred.authenticatorData[32] == 0x01,
        "silent assertion with preferred UV and no passcode signs silently with UV bit clear (0x01)"
      )
    } else {
      check(false, "silent assertion with preferred UV and no passcode should proceed unverified")
    }
  }

  do {
    let (coord, _, server, verifier, _, _) = makeCoordinator(canEvaluate: true, authResult: .verified, hasSession: false)
    let result = runAsync {
      await coord.provideCredentialWithoutUserInteraction(for: makeRequest(preference: .discouraged))
    }
    check(
      result == .failure(.userInteractionRequired) && verifier.promptReasons.isEmpty && server.signCalls == 0,
      "silent assertion without session escalates to userInteractionRequired with zero signing"
    )
  }
} else {
  check(false, "macOS 14+ required to run Apple passkey coordinator tests")
}

exit(failed == 0 ? 0 : 1)
