package sh.jive.passkeyprovider

import android.util.Base64
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.security.MessageDigest
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec

/**
 * Pure Kotlin WebAuthn attestation, authenticatorData, COSE_Key, and ASN.1 DER signature helpers.
 * Mirrors `src/passkeyProvider/webauthn.ts` and `@jive-sh/jive/src/modules/security-key/webauthn.ts` byte-for-byte,
 * except that the flags here say whether the person was verified.
 */
internal object JiveWebAuthn {
  private const val FLAG_USER_PRESENT: Int = 0x01
  private const val FLAG_USER_VERIFIED: Int = 0x04
  private const val FLAG_ATTESTED_CREDENTIAL: Int = 0x40

  fun sha256(bytes: ByteArray): ByteArray {
    return MessageDigest.getInstance("SHA-256").digest(bytes)
  }

  fun base64UrlEncode(bytes: ByteArray): String {
    return Base64.encodeToString(bytes, Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP)
  }

  fun base64UrlDecode(input: String): ByteArray {
    val cleaned = input.trim().replace('-', '+').replace('_', '/')
    val padded = when (cleaned.length % 4) {
      2 -> "$cleaned=="
      3 -> "$cleaned="
      else -> cleaned
    }
    return Base64.decode(padded, Base64.DEFAULT)
  }

  fun orgSessionToken(orgMasterKey: String, organization: String): String {
    val key = base64UrlDecode(orgMasterKey)
    require(key.size == 32) { "Invalid organization master key" }
    val mac = Mac.getInstance("HmacSHA256")
    mac.init(SecretKeySpec(key, "HmacSHA256"))
    val digest = mac.doFinal("jive-org-session-v1:$organization".toByteArray(Charsets.UTF_8))
    return "jive_org_" + base64UrlEncode(digest)
  }

  fun organizationUserHandle(organization: String): ByteArray {
    return "jive:$organization".toByteArray(Charsets.UTF_8)
  }

  fun androidApkKeyHashOrigin(signingCertBytes: ByteArray): String {
    return "android:apk-key-hash:${base64UrlEncode(sha256(signingCertBytes))}"
  }

  /**
   * Converts a 64-byte raw IEEE P1363 ECDSA P-256 signature (`r || s`) returned by
   * `keys:signPasskeyAssertion` into strict ASN.1 DER (`SEQUENCE { INTEGER r, INTEGER s }`).
   */
  fun rawEcdsaToDer(raw: ByteArray): ByteArray {
    require(raw.size == 64) { "Expected 64-byte raw ECDSA signature, got ${raw.size} bytes" }
    val rDer = encodeDerInteger(raw.copyOfRange(0, 32))
    val sDer = encodeDerInteger(raw.copyOfRange(32, 64))
    val out = ByteArrayOutputStream(2 + rDer.size + sDer.size)
    out.write(0x30)
    out.write(rDer.size + sDer.size)
    out.write(rDer)
    out.write(sDer)
    return out.toByteArray()
  }

  private fun encodeDerInteger(component: ByteArray): ByteArray {
    var start = 0
    while (start < component.size - 1 && component[start] == 0.toByte()) {
      start++
    }
    val trimmed = component.copyOfRange(start, component.size)
    val needsZero = (trimmed[0].toInt() and 0x80) != 0
    val out = ByteArrayOutputStream(2 + trimmed.size + if (needsZero) 1 else 0)
    out.write(0x02)
    out.write(trimmed.size + if (needsZero) 1 else 0)
    if (needsZero) out.write(0x00)
    out.write(trimmed)
    return out.toByteArray()
  }

  private fun cborHeader(major: Int, value: Int): ByteArray {
    return when {
      value < 24 -> byteArrayOf(((major shl 5) or value).toByte())
      value < 256 -> byteArrayOf(((major shl 5) or 24).toByte(), value.toByte())
      else -> byteArrayOf(
        ((major shl 5) or 25).toByte(),
        ((value shr 8) and 0xff).toByte(),
        (value and 0xff).toByte(),
      )
    }
  }

  private fun cborText(value: String): ByteArray {
    val utf8 = value.toByteArray(Charsets.UTF_8)
    return concat(cborHeader(3, utf8.size), utf8)
  }

  private fun cborBytes(value: ByteArray): ByteArray {
    return concat(cborHeader(2, value.size), value)
  }

  private fun cborNegative(value: Int): ByteArray {
    return cborHeader(1, -1 - value)
  }

  fun coseP256FromSpki(spki: ByteArray): ByteArray {
    require(spki.size == 91 && spki[spki.size - 65] == 0x04.toByte()) {
      "Expected 91-byte uncompressed P-256 SPKI public key"
    }
    val pointStart = spki.size - 65
    val x = spki.copyOfRange(pointStart + 1, pointStart + 33)
    val y = spki.copyOfRange(pointStart + 33, pointStart + 65)
    return concat(
      byteArrayOf(0xa5.toByte()),
      cborHeader(0, 1), cborHeader(0, 2),
      cborHeader(0, 3), cborNegative(-7),
      cborNegative(-1), cborHeader(0, 1),
      cborNegative(-2), cborBytes(x),
      cborNegative(-3), cborBytes(y),
    )
  }

  private fun flagsOf(isUserVerified: Boolean): Int = if (isUserVerified) FLAG_USER_PRESENT or FLAG_USER_VERIFIED else FLAG_USER_PRESENT

  fun buildAssertionAuthenticatorData(rpId: String, isUserVerified: Boolean): ByteArray {
    val rpIdHash = sha256(rpId.toByteArray(Charsets.UTF_8))
    return concat(rpIdHash, byteArrayOf(flagsOf(isUserVerified).toByte(), 0, 0, 0, 0))
  }

  fun buildRegistrationAuthenticatorData(
    rpId: String,
    credentialId: ByteArray,
    publicKeySpki: ByteArray,
    isUserVerified: Boolean,
  ): ByteArray {
    require(credentialId.isNotEmpty() && credentialId.size <= 1023) {
      "Invalid credentialId length: ${credentialId.size}"
    }
    val rpIdHash = sha256(rpId.toByteArray(Charsets.UTF_8))
    val cose = coseP256FromSpki(publicKeySpki)
    return concat(
      rpIdHash,
      byteArrayOf((flagsOf(isUserVerified) or FLAG_ATTESTED_CREDENTIAL).toByte(), 0, 0, 0, 0),
      ByteArray(16),
      byteArrayOf(((credentialId.size shr 8) and 0xff).toByte(), (credentialId.size and 0xff).toByte()),
      credentialId,
      cose,
    )
  }

  fun buildAttestationObject(authenticatorData: ByteArray): ByteArray {
    return concat(
      byteArrayOf(0xa3.toByte()),
      cborText("fmt"), cborText("none"),
      cborText("attStmt"), byteArrayOf(0xa0.toByte()),
      cborText("authData"), cborBytes(authenticatorData),
    )
  }

  fun buildClientDataJson(
    kind: String,
    challengeBase64Url: String,
    origin: String,
    androidPackageName: String? = null,
  ): ByteArray {
    val json = JSONObject()
      .put("type", if (kind == "create") "webauthn.create" else "webauthn.get")
      .put("challenge", challengeBase64Url)
      .put("origin", origin)
      .put("crossOrigin", false)
    if (androidPackageName != null) {
      json.put("androidPackageName", androidPackageName)
    }
    return json.toString().toByteArray(Charsets.UTF_8)
  }

  fun buildCreateResponseJson(
    credentialIdBase64Url: String,
    clientDataJson: ByteArray,
    authenticatorData: ByteArray,
    attestationObject: ByteArray,
    publicKeySpki: ByteArray,
  ): String {
    val response = JSONObject()
      .put("clientDataJSON", base64UrlEncode(clientDataJson))
      .put("attestationObject", base64UrlEncode(attestationObject))
      .put("authenticatorData", base64UrlEncode(authenticatorData))
      .put("publicKey", base64UrlEncode(publicKeySpki))
      .put("publicKeyAlgorithm", -7)
      .put("transports", JSONArray().put("internal").put("hybrid"))

    return JSONObject()
      .put("id", credentialIdBase64Url)
      .put("rawId", credentialIdBase64Url)
      .put("type", "public-key")
      .put("authenticatorAttachment", "platform")
      .put("response", response)
      .put("clientExtensionResults", JSONObject())
      .toString()
  }

  fun buildGetResponseJson(
    credentialIdBase64Url: String,
    clientDataJson: ByteArray,
    authenticatorData: ByteArray,
    signatureDer: ByteArray,
    userHandle: ByteArray,
  ): String {
    val response = JSONObject()
      .put("clientDataJSON", base64UrlEncode(clientDataJson))
      .put("authenticatorData", base64UrlEncode(authenticatorData))
      .put("signature", base64UrlEncode(signatureDer))
      .put("userHandle", base64UrlEncode(userHandle))

    return JSONObject()
      .put("id", credentialIdBase64Url)
      .put("rawId", credentialIdBase64Url)
      .put("type", "public-key")
      .put("authenticatorAttachment", "platform")
      .put("response", response)
      .put("clientExtensionResults", JSONObject())
      .toString()
  }

  fun concat(vararg parts: ByteArray): ByteArray {
    var total = 0
    for (p in parts) total += p.size
    val out = ByteArray(total)
    var offset = 0
    for (p in parts) {
      System.arraycopy(p, 0, out, offset, p.size)
      offset += p.size
    }
    return out
  }
}
