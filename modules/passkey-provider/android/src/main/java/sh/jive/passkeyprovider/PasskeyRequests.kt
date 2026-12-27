package sh.jive.passkeyprovider

import org.json.JSONObject

/** What a request to sign in accepts. Offering a passkey and signing with one are both decided here. */
internal data class SignInRequest(
  val rpId: String,
  /** The credentials the site lists in `allowCredentials`, or null when it lists none and takes any passkey of its own. */
  private val listedCredentials: Set<String>?,
) {
  fun accepts(passkey: CachedPasskey): Boolean =
    passkey.rpId == rpId && (listedCredentials == null || unpadded(passkey.credentialId) in listedCredentials)
}

/** Null for a request that can't be read or is for no known site. */
internal fun readSignInRequest(requestJson: String, caller: RequestCaller?): SignInRequest? = runCatching {
  val request = JSONObject(requestJson)
  siteOf(request, "rpId", caller)?.let { SignInRequest(rpId = it, listedCredentials = listedCredentialsOf(request)) }
}.getOrNull()

/** The site a new passkey is for. Null for a request that can't be read or is for no known site. */
internal fun readSiteOfCreation(requestJson: String, caller: RequestCaller?): String? = runCatching {
  siteOf(JSONObject(requestJson).optJSONObject("rp") ?: JSONObject(), "id", caller)
}.getOrNull()

internal fun readChallenge(requestJson: String): String = JSONObject(requestJson).getString("challenge")

internal fun readVerificationOfSignIn(requestJson: String): UserVerification = userVerificationOf(JSONObject(requestJson))

internal fun readVerificationOfCreation(requestJson: String): UserVerification =
  userVerificationOf(JSONObject(requestJson).optJSONObject("authenticatorSelection") ?: JSONObject())

/** The cached passkeys that can answer the request: ones the site accepts, of an organization the account owns. */
internal fun passkeysFor(
  request: SignInRequest,
  passkeys: List<CachedPasskey>,
  ownedOrganizations: List<CachedOrganization>,
): List<CachedPasskey> {
  val owned = ownedOrganizations.map { it.name }.toSet()
  return passkeys.filter { it.organization in owned && request.accepts(it) }
}

/** WebAuthn takes a missing or unknown value as "preferred". */
private fun userVerificationOf(holder: JSONObject): UserVerification = when (holder.optString("userVerification")) {
  "required" -> UserVerification.REQUIRED
  "discouraged" -> UserVerification.DISCOURAGED
  else -> UserVerification.PREFERRED
}

/** The site a request names. WebAuthn lets a website leave it out, and then it is the website's own host. */
private fun siteOf(holder: JSONObject, key: String, caller: RequestCaller?): String? =
  if (holder.isNull(key)) websiteHostOf(caller) else holder.getString(key).trim().lowercase().ifEmpty { null }

/** A list with nothing usable in it still accepts nothing: only an absent or empty one accepts any passkey. */
private fun listedCredentialsOf(request: JSONObject): Set<String>? {
  if (request.isNull("allowCredentials")) return null
  val list = request.getJSONArray("allowCredentials")
  if (list.length() == 0) return null
  return (0 until list.length())
    .mapNotNull { list.optJSONObject(it) }
    .map { unpadded(it.optString("id")) }
    .filter { it.isNotEmpty() }
    .toSet()
}

private fun unpadded(base64Url: String): String = base64Url.trim().trimEnd('=')
