package sh.jive.passkeyprovider

import android.content.Context
import android.content.SharedPreferences
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey
import org.json.JSONArray
import org.json.JSONObject

data class CachedOrganization(
  val name: String,
  val convexUrl: String,
) {
  val displayName: String get() = "Jive ($name)"
}

data class CachedPasskey(
  val organization: String,
  val displayName: String,
  val rpId: String,
  val credentialId: String,
  val publicKeySpki: String,
  val userHandle: String,
  val recordIdentifier: String,
)

/**
 * Android Keystore-backed `EncryptedSharedPreferences` store shared between the main Jive app
 * (`JivePasskeyProviderModule`), `JiveCredentialProviderService`, and `JivePasskeyActivity`.
 */
internal class JivePasskeyStore(context: Context) {
  private val appContext = context.applicationContext

  private val prefs: SharedPreferences by lazy {
    val masterKey = MasterKey.Builder(appContext)
      .setKeyScheme(MasterKey.KeyScheme.AES256_GCM)
      .build()
    EncryptedSharedPreferences.create(
      appContext,
      PREFS_FILE,
      masterKey,
      EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
      EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM,
    )
  }

  fun saveSession(sessionToken: String, serverUrl: String) {
    prefs.edit()
      .putString(KEY_SESSION_TOKEN, sessionToken)
      .putString(KEY_SERVER_URL, serverUrl.trimEnd('/'))
      .apply()
  }

  fun readSessionToken(): String? {
    return prefs.getString(KEY_SESSION_TOKEN, null)?.takeIf { it.isNotEmpty() }
  }

  fun readServerUrl(): String? {
    return prefs.getString(KEY_SERVER_URL, null)?.trimEnd('/')?.takeIf { it.isNotEmpty() }
  }

  fun saveOrganizationsJson(json: String) {
    prefs.edit().putString(KEY_ORGANIZATIONS_JSON, json).apply()
  }

  fun readOrganizations(): List<CachedOrganization> {
    val raw = prefs.getString(KEY_ORGANIZATIONS_JSON, null) ?: return emptyList()
    return runCatching {
      val array = JSONArray(raw)
      buildList {
        for (i in 0 until array.length()) {
          val obj = array.getJSONObject(i)
          val name = obj.optString("name", "").trim()
          val url = obj.optString("convexUrl", "").trim().trimEnd('/')
          if (name.isNotEmpty() && url.isNotEmpty()) {
            add(CachedOrganization(name = name, convexUrl = url))
          }
        }
      }
    }.getOrDefault(emptyList())
  }

  fun findOrganization(name: String): CachedOrganization? {
    return readOrganizations().firstOrNull { it.name == name }
  }

  fun savePasskeysJson(json: String) {
    prefs.edit().putString(KEY_PASSKEYS_JSON, json).apply()
  }

  fun readPasskeys(): List<CachedPasskey> {
    val raw = prefs.getString(KEY_PASSKEYS_JSON, null) ?: return emptyList()
    return runCatching {
      val array = JSONArray(raw)
      buildList {
        for (i in 0 until array.length()) {
          val obj = array.getJSONObject(i)
          val org = obj.optString("organization", "").trim()
          val rpId = obj.optString("rpId", "").trim().lowercase()
          val credentialId = obj.optString("credentialId", "").trim()
          if (org.isNotEmpty() && rpId.isNotEmpty() && credentialId.isNotEmpty()) {
            add(
              CachedPasskey(
                organization = org,
                displayName = obj.optString("displayName", "Jive ($org)"),
                rpId = rpId,
                credentialId = credentialId,
                publicKeySpki = obj.optString("publicKeySpki", ""),
                userHandle = obj.optString("userHandle", ""),
                recordIdentifier = obj.optString("recordIdentifier", "$org:$credentialId"),
              ),
            )
          }
        }
      }
    }.getOrDefault(emptyList())
  }

  fun upsertPasskey(passkey: CachedPasskey) {
    val updated = readPasskeys()
      .filterNot { it.recordIdentifier == passkey.recordIdentifier }
      .plus(passkey)
      .sortedWith(compareBy({ it.organization }, { it.rpId }, { it.credentialId }))

    val array = JSONArray()
    for (item in updated) {
      array.put(
        JSONObject()
          .put("organization", item.organization)
          .put("displayName", item.displayName)
          .put("rpId", item.rpId)
          .put("credentialId", item.credentialId)
          .put("publicKeySpki", item.publicKeySpki)
          .put("userHandle", item.userHandle)
          .put("recordIdentifier", item.recordIdentifier),
      )
    }
    savePasskeysJson(array.toString())
  }

  fun clearAll() {
    prefs.edit()
      .remove(KEY_SESSION_TOKEN)
      .remove(KEY_SERVER_URL)
      .remove(KEY_ORGANIZATIONS_JSON)
      .remove(KEY_PASSKEYS_JSON)
      .apply()
  }

  companion object {
    private const val PREFS_FILE = "jive_passkey_provider_prefs"
    private const val KEY_SESSION_TOKEN = "sessionToken"
    private const val KEY_SERVER_URL = "serverUrl"
    private const val KEY_ORGANIZATIONS_JSON = "organizationsJson"
    private const val KEY_PASSKEYS_JSON = "passkeysJson"
  }
}
