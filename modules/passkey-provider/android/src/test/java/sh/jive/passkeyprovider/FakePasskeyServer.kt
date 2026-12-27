package sh.jive.passkeyprovider

import org.json.JSONObject
import java.security.KeyPairGenerator
import java.security.Signature
import java.security.spec.ECGenParameterSpec

/** An organization's server with one real key, and the calls it heard. */
internal class FakePasskeyServer : PasskeyServer {
  val credentialId = "bXktcGFzc2tleQ"
  val calls = mutableListOf<String>()
  private val keys = KeyPairGenerator.getInstance("EC").apply { initialize(ECGenParameterSpec("secp256r1")) }.generateKeyPair()

  override fun requestOrganizationAccessToken(serverUrl: String, sessionToken: String, organization: String): String {
    calls.add("token $organization")
    return "token"
  }

  override fun createPasskey(orgConvexUrl: String, accessToken: String, rpId: String, origin: String, challenge: String): OrgPasskeyResult {
    calls.add("create $rpId $origin $challenge")
    return OrgPasskeyResult(credentialId = credentialId, publicKeySpki = JiveWebAuthn.base64UrlEncode(keys.public.encoded), rpId = rpId)
  }

  override fun signPasskeyAssertion(orgConvexUrl: String, accessToken: String, rpId: String, credentialId: String, signedBytes: ByteArray): ByteArray {
    calls.add("sign $rpId $credentialId")
    val der = Signature.getInstance("SHA256withECDSA").run {
      initSign(keys.private)
      update(signedBytes)
      sign()
    }
    val firstLength = der[3].toInt()
    return integerOf(der, 4, firstLength) + integerOf(der, 6 + firstLength, der[5 + firstLength].toInt())
  }

  /** One of the two numbers of a DER signature, as the 32 bytes the real server sends. */
  private fun integerOf(der: ByteArray, start: Int, length: Int): ByteArray {
    val bytes = der.copyOfRange(start, start + length).dropWhile { it == 0.toByte() }.toByteArray()
    return ByteArray(32 - bytes.size) + bytes
  }

  /** Whether a website that expects this client data accepts the answer. */
  fun verifies(response: JSONObject, clientData: ByteArray): Boolean = Signature.getInstance("SHA256withECDSA").run {
    initVerify(keys.public)
    update(bytes(response, "authenticatorData") + JiveWebAuthn.sha256(clientData))
    verify(bytes(response, "signature"))
  }
}

internal fun responseOf(json: String): JSONObject = JSONObject(json).getJSONObject("response")
internal fun bytes(response: JSONObject, name: String): ByteArray = JiveWebAuthn.base64UrlDecode(response.getString(name))
