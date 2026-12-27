import Foundation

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
