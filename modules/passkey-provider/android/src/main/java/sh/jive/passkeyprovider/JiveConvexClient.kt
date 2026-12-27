package sh.jive.passkeyprovider

import android.util.Base64
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL

data class OrgPasskeyResult(
  val credentialId: String,
  val publicKeySpki: String,
  val rpId: String,
)

/** What a passkey ceremony asks Jive's server and the organization's own. */
internal interface PasskeyServer {
  fun requestOrganizationAccessToken(serverUrl: String, sessionToken: String, organization: String): String
  fun createPasskey(orgConvexUrl: String, accessToken: String, rpId: String, origin: String, challenge: String): OrgPasskeyResult
  /** The 64-byte raw signature (`r || s`). */
  fun signPasskeyAssertion(orgConvexUrl: String, accessToken: String, rpId: String, credentialId: String, signedBytes: ByteArray): ByteArray
}

/**
 * Minimal Convex HTTP API (`/api/action`) client speaking `convex_encoded_json`
 * and `$bytes` wrappers for `@jive-sh/server` and organization Convex servers.
 */
internal class JiveConvexClient(private val timeoutMs: Int = 15_000) : PasskeyServer {

  override fun requestOrganizationAccessToken(
    serverUrl: String,
    sessionToken: String,
    organization: String,
  ): String {
    val value = invoke(
      baseUrl = serverUrl,
      endpoint = "api/action",
      path = "organizations:accessToken",
      args = JSONObject()
        .put("sessionToken", sessionToken)
        .put("organization", organization),
      bearerToken = null,
    )
    val obj = value as? JSONObject ?: throw IOException("Malformed organizations:accessToken response")
    val token = obj.optString("token", "")
    if (token.isEmpty()) throw IOException("Missing token in organizations:accessToken response")
    return token
  }

  override fun createPasskey(
    orgConvexUrl: String,
    accessToken: String,
    rpId: String,
    origin: String,
    challenge: String,
  ): OrgPasskeyResult {
    val args = JSONObject().put("rpId", rpId).put("origin", origin).put("challenge", challenge)
    val value = invoke(
      baseUrl = orgConvexUrl,
      endpoint = "api/action",
      path = "keys:createPasskey",
      args = args,
      bearerToken = accessToken,
    )
    return parsePasskeyRecord(value)
  }

  override fun signPasskeyAssertion(
    orgConvexUrl: String,
    accessToken: String,
    rpId: String,
    credentialId: String,
    signedBytes: ByteArray,
  ): ByteArray {
    val bytesWrapper = JSONObject().put(
      "\$bytes",
      Base64.encodeToString(signedBytes, Base64.NO_WRAP),
    )
    val value = invoke(
      baseUrl = orgConvexUrl,
      endpoint = "api/action",
      path = "keys:signPasskeyAssertion",
      args = JSONObject()
        .put("rpId", rpId)
        .put("credentialId", credentialId)
        .put("signedBytes", bytesWrapper),
      bearerToken = accessToken,
    )
    val obj = value as? JSONObject ?: throw IOException("Malformed keys:signPasskeyAssertion response")
    val sigWrapper = obj.optJSONObject("signature") ?: throw IOException("Missing signature wrapper")
    val sigBase64 = sigWrapper.optString("\$bytes", "")
    if (sigBase64.isEmpty()) throw IOException("Missing \$bytes signature payload")
    return Base64.decode(sigBase64, Base64.DEFAULT)
  }

  private fun parsePasskeyRecord(value: Any?): OrgPasskeyResult {
    val obj = value as? JSONObject ?: throw IOException("Expected passkey record object")
    val credentialId = obj.optString("credentialId", "")
    val publicKeySpki = obj.optString("publicKeySpki", "")
    val rpId = obj.optString("rpId", "")
    if (credentialId.isEmpty() || publicKeySpki.isEmpty() || rpId.isEmpty()) {
      throw IOException("Incomplete passkey record returned by org server")
    }
    return OrgPasskeyResult(credentialId = credentialId, publicKeySpki = publicKeySpki, rpId = rpId)
  }

  private fun invoke(
    baseUrl: String,
    endpoint: String,
    path: String,
    args: JSONObject,
    bearerToken: String?,
  ): Any? {
    val trimmed = baseUrl.trimEnd('/')
    val conn = (URL("$trimmed/$endpoint").openConnection() as HttpURLConnection).apply {
      requestMethod = "POST"
      connectTimeout = timeoutMs
      readTimeout = timeoutMs
      doOutput = true
      setRequestProperty("Content-Type", "application/json")
      if (bearerToken != null) {
        setRequestProperty("Authorization", "Bearer $bearerToken")
      }
    }

    val requestPayload = JSONObject()
      .put("path", path)
      .put("format", "convex_encoded_json")
      .put("args", JSONArray().put(args))

    try {
      conn.outputStream.use { out ->
        out.write(requestPayload.toString().toByteArray(Charsets.UTF_8))
      }
      val statusCode = conn.responseCode
      val stream = if (statusCode in 200..299) conn.inputStream else conn.errorStream
      val responseText = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() } ?: ""
      val json = runCatching { JSONObject(responseText) }.getOrNull()
        ?: throw IOException("Convex HTTP $statusCode: $responseText")

      return when (json.optString("status")) {
        "success" -> if (json.isNull("value")) null else json.get("value")
        "error" -> throw IOException(json.optString("errorMessage", "Convex call failed"))
        else -> throw IOException("Convex HTTP $statusCode: $responseText")
      }
    } finally {
      conn.disconnect()
    }
  }
}
