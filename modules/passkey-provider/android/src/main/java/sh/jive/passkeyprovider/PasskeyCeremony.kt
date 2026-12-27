package sh.jive.passkeyprovider

internal class PasskeyRefusedException(message: String) : Exception(message)

internal data class CreatedPasskey(val responseJson: String, val passkey: CachedPasskey)

/**
 * Makes a passkey or signs in with one on an organization's own server, and writes the answer the website reads. It
 * refuses whatever the request doesn't allow, whichever way it was reached. `isUserVerified` is what the website is told:
 * true only when the person passed Android's prompt for this very request.
 */
internal class PasskeyCeremony(
  private val sessionToken: String,
  private val serverUrl: String,
  private val server: PasskeyServer = JiveConvexClient(),
) {
  /** The site a new passkey is for. Throws for a request that [create] refuses, so that nobody is prompted for one. */
  fun checkCreation(requestJson: String, caller: RequestCaller): String {
    val rpId = readSiteOfCreation(requestJson, caller)
      ?: throw PasskeyRefusedException("This passkey request names no website")
    readChallenge(requestJson)
    return rpId
  }

  /** The site to sign in to. Throws for a request that [signIn] refuses, so that nobody is prompted for one. */
  fun checkSignIn(organization: CachedOrganization, passkey: CachedPasskey, requestJson: String, caller: RequestCaller): String {
    val request = readSignInRequest(requestJson, caller)
      ?: throw PasskeyRefusedException("This passkey request names no website")
    if (passkeysFor(request, listOf(passkey), listOf(organization)).isEmpty()) {
      throw PasskeyRefusedException("${request.rpId} doesn't accept this passkey")
    }
    readChallenge(requestJson)
    return request.rpId
  }

  fun create(organization: CachedOrganization, requestJson: String, caller: RequestCaller, isUserVerified: Boolean): CreatedPasskey {
    val rpId = checkCreation(requestJson, caller)
    refuseUnverified(rpId, readVerificationOfCreation(requestJson), isUserVerified)
    val challenge = readChallenge(requestJson)
    val created = server.createPasskey(
      orgConvexUrl = organization.convexUrl,
      accessToken = accessTokenFor(organization),
      rpId = rpId,
      origin = caller.origin,
      challenge = challenge,
    )
    val publicKeySpki = JiveWebAuthn.base64UrlDecode(created.publicKeySpki)
    val authenticatorData = JiveWebAuthn.buildRegistrationAuthenticatorData(
      rpId = rpId,
      credentialId = JiveWebAuthn.base64UrlDecode(created.credentialId),
      publicKeySpki = publicKeySpki,
      isUserVerified = isUserVerified,
    )
    val responseJson = JiveWebAuthn.buildCreateResponseJson(
      credentialIdBase64Url = created.credentialId,
      clientDataJson = clientDataOf("create", challenge, caller),
      authenticatorData = authenticatorData,
      attestationObject = JiveWebAuthn.buildAttestationObject(authenticatorData),
      publicKeySpki = publicKeySpki,
    )
    return CreatedPasskey(
      responseJson = responseJson,
      passkey = CachedPasskey(
        organization = organization.name,
        displayName = organization.displayName,
        rpId = rpId,
        credentialId = created.credentialId,
        publicKeySpki = created.publicKeySpki,
        userHandle = JiveWebAuthn.base64UrlEncode(JiveWebAuthn.organizationUserHandle(organization.name)),
        recordIdentifier = "${organization.name}:${created.credentialId}",
      ),
    )
  }

  /** [clientDataHash] is what the caller asks to have signed in place of the client data written here. */
  fun signIn(
    organization: CachedOrganization,
    passkey: CachedPasskey,
    requestJson: String,
    clientDataHash: ByteArray?,
    caller: RequestCaller,
    isUserVerified: Boolean,
  ): String {
    val rpId = checkSignIn(organization, passkey, requestJson, caller)
    refuseUnverified(rpId, readVerificationOfSignIn(requestJson), isUserVerified)
    val clientDataJson = clientDataOf("get", readChallenge(requestJson), caller)
    val authenticatorData = JiveWebAuthn.buildAssertionAuthenticatorData(rpId, isUserVerified)
    // A hash hides which website it is for, so only a trusted browser's is signed.
    val signedHash = when (caller) {
      is RequestCaller.Browser -> clientDataHash ?: JiveWebAuthn.sha256(clientDataJson)
      is RequestCaller.App -> JiveWebAuthn.sha256(clientDataJson)
    }
    val signature = server.signPasskeyAssertion(
      orgConvexUrl = organization.convexUrl,
      accessToken = accessTokenFor(organization),
      rpId = rpId,
      credentialId = passkey.credentialId,
      signedBytes = JiveWebAuthn.concat(authenticatorData, signedHash),
    )
    return JiveWebAuthn.buildGetResponseJson(
      credentialIdBase64Url = passkey.credentialId,
      clientDataJson = clientDataJson,
      authenticatorData = authenticatorData,
      signatureDer = JiveWebAuthn.rawEcdsaToDer(signature),
      userHandle = JiveWebAuthn.organizationUserHandle(organization.name),
    )
  }

  private fun refuseUnverified(rpId: String, userVerification: UserVerification, isUserVerified: Boolean) {
    if (userVerification == UserVerification.REQUIRED && !isUserVerified) {
      throw PasskeyRefusedException("$rpId requires a fingerprint, a face or the screen lock")
    }
  }

  private fun accessTokenFor(organization: CachedOrganization): String = server.requestOrganizationAccessToken(
    serverUrl = serverUrl,
    sessionToken = sessionToken,
    organization = organization.name,
  )

  private fun clientDataOf(kind: String, challenge: String, caller: RequestCaller): ByteArray = JiveWebAuthn.buildClientDataJson(
    kind = kind,
    challengeBase64Url = challenge,
    origin = caller.origin,
    androidPackageName = (caller as? RequestCaller.App)?.packageName,
  )
}
