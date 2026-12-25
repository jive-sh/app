package sh.jive.passkeyprovider

import android.app.Activity
import android.app.AlertDialog
import android.content.Intent
import android.os.Build
import android.os.Bundle
import androidx.annotation.RequiresApi
import androidx.credentials.CreatePublicKeyCredentialRequest
import androidx.credentials.CreatePublicKeyCredentialResponse
import androidx.credentials.GetCredentialResponse
import androidx.credentials.GetPublicKeyCredentialOption
import androidx.credentials.PublicKeyCredential
import androidx.credentials.exceptions.CreateCredentialCancellationException
import androidx.credentials.exceptions.CreateCredentialUnknownException
import androidx.credentials.exceptions.GetCredentialCancellationException
import androidx.credentials.exceptions.GetCredentialUnknownException
import androidx.credentials.provider.CallingAppInfo
import androidx.credentials.provider.PendingIntentHandler
import org.json.JSONObject
import java.util.concurrent.Executors

/**
 * Continuation Activity launched by Android 14+ Credential Manager when the user selects a
 * `Jive (<org>)` entry to register or assert a passkey.
 */
@RequiresApi(Build.VERSION_CODES.UPSIDE_DOWN_CAKE)
class JivePasskeyActivity : Activity() {
  private val executor = Executors.newSingleThreadExecutor()

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)

    val mode = intent.getStringExtra(EXTRA_MODE)
    when (mode) {
      MODE_CREATE -> handleCreateRequest()
      MODE_GET -> handleGetRequest()
      else -> {
        setResult(RESULT_CANCELED)
        finish()
      }
    }
  }

  override fun onDestroy() {
    executor.shutdownNow()
    super.onDestroy()
  }

  private fun handleCreateRequest() {
    val providerRequest = PendingIntentHandler.retrieveProviderCreateCredentialRequest(intent)
    val publicKeyRequest = providerRequest?.callingRequest as? CreatePublicKeyCredentialRequest
    if (providerRequest == null || publicKeyRequest == null) {
      failCreate(CreateCredentialUnknownException("Missing public key credential creation request"))
      return
    }

    val store = JivePasskeyStore(applicationContext)
    val sessionToken = store.readSessionToken()
    val serverUrl = store.readServerUrl()
    if (sessionToken == null || serverUrl == null) {
      failCreate(CreateCredentialUnknownException("Sign in to the Jive app first"))
      return
    }

    val orgName = intent.getStringExtra(EXTRA_ORG_NAME)
    val selectedOrg = orgName?.let { store.findOrganization(it) }
    if (selectedOrg != null) {
      executeCreate(store, sessionToken, serverUrl, selectedOrg, publicKeyRequest, providerRequest.callingAppInfo)
      return
    }

    val orgs = store.readOrganizations()
    if (orgs.isEmpty()) {
      failCreate(CreateCredentialUnknownException("No Jive organizations synced"))
      return
    }
    showOrganizationPicker(
      title = "Save Passkey in Jive",
      orgs = orgs,
      onSelected = { org ->
        executeCreate(store, sessionToken, serverUrl, org, publicKeyRequest, providerRequest.callingAppInfo)
      },
      onCancelled = { failCreate(CreateCredentialCancellationException("User cancelled")) },
    )
  }

  private fun executeCreate(
    store: JivePasskeyStore,
    sessionToken: String,
    serverUrl: String,
    org: CachedOrganization,
    request: CreatePublicKeyCredentialRequest,
    callingAppInfo: CallingAppInfo,
  ) {
    executor.execute {
      try {
        val requestJson = JSONObject(request.requestJson)
        val rpId = requestJson.getJSONObject("rp").getString("id").trim().lowercase()
        val challenge = requestJson.getString("challenge")
        val origin = resolveOrigin(callingAppInfo, rpId)
        val androidPackageName = if (callingAppInfo.isOriginPopulated()) null else callingAppInfo.packageName

        val client = JiveConvexClient()
        val accessToken = client.requestOrganizationAccessToken(
          serverUrl = serverUrl,
          sessionToken = sessionToken,
          organization = org.name,
        )
        val created = client.createPasskey(
          orgConvexUrl = org.convexUrl,
          accessToken = accessToken,
          rpId = rpId,
          origin = origin,
          challenge = challenge,
        )

        val credentialIdBytes = JiveWebAuthn.base64UrlDecode(created.credentialId)
        val publicKeySpkiBytes = JiveWebAuthn.base64UrlDecode(created.publicKeySpki)
        val authData = JiveWebAuthn.buildRegistrationAuthenticatorData(
          rpId = rpId,
          credentialId = credentialIdBytes,
          publicKeySpki = publicKeySpkiBytes,
        )
        val attestationObject = JiveWebAuthn.buildAttestationObject(authData)
        val clientDataJson = JiveWebAuthn.buildClientDataJson(
          kind = "create",
          challengeBase64Url = challenge,
          origin = origin,
          androidPackageName = androidPackageName,
        )
        val responseJson = JiveWebAuthn.buildCreateResponseJson(
          credentialIdBase64Url = created.credentialId,
          clientDataJson = clientDataJson,
          authenticatorData = authData,
          attestationObject = attestationObject,
          publicKeySpki = publicKeySpkiBytes,
        )

        val userHandle = JiveWebAuthn.organizationUserHandle(org.name)
        store.upsertPasskey(
          CachedPasskey(
            organization = org.name,
            displayName = org.displayName,
            rpId = rpId,
            credentialId = created.credentialId,
            publicKeySpki = created.publicKeySpki,
            userHandle = JiveWebAuthn.base64UrlEncode(userHandle),
            recordIdentifier = "${org.name}:${created.credentialId}",
          ),
        )

        val resultIntent = Intent()
        PendingIntentHandler.setCreateCredentialResponse(
          resultIntent,
          CreatePublicKeyCredentialResponse(responseJson),
        )
        runOnUiThread {
          setResult(RESULT_OK, resultIntent)
          finish()
        }
      } catch (error: Exception) {
        failCreate(CreateCredentialUnknownException(error.message ?: "Passkey creation failed"))
      }
    }
  }

  private fun handleGetRequest() {
    val providerRequest = PendingIntentHandler.retrieveProviderGetCredentialRequest(intent)
    val option = providerRequest?.credentialOptions
      ?.filterIsInstance<GetPublicKeyCredentialOption>()
      ?.firstOrNull()
    if (providerRequest == null || option == null) {
      failGet(GetCredentialUnknownException("Missing public key credential request option"))
      return
    }

    val store = JivePasskeyStore(applicationContext)
    val sessionToken = store.readSessionToken()
    val serverUrl = store.readServerUrl()
    if (sessionToken == null || serverUrl == null) {
      failGet(GetCredentialUnknownException("Sign in to the Jive app first"))
      return
    }

    val orgName = intent.getStringExtra(EXTRA_ORG_NAME)
    val credentialId = intent.getStringExtra(EXTRA_CREDENTIAL_ID)
    val selectedOrg = orgName?.let { store.findOrganization(it) }
    if (selectedOrg != null) {
      executeGet(store, sessionToken, serverUrl, selectedOrg, credentialId, option, providerRequest.callingAppInfo)
      return
    }

    val orgs = store.readOrganizations()
    if (orgs.isEmpty()) {
      failGet(GetCredentialUnknownException("No Jive organizations synced"))
      return
    }
    showOrganizationPicker(
      title = "Sign In with Jive",
      orgs = orgs,
      onSelected = { org ->
        executeGet(store, sessionToken, serverUrl, org, null, option, providerRequest.callingAppInfo)
      },
      onCancelled = { failGet(GetCredentialCancellationException("User cancelled")) },
    )
  }

  private fun executeGet(
    store: JivePasskeyStore,
    sessionToken: String,
    serverUrl: String,
    org: CachedOrganization,
    knownCredentialId: String?,
    option: GetPublicKeyCredentialOption,
    callingAppInfo: CallingAppInfo,
  ) {
    executor.execute {
      try {
        val requestJson = JSONObject(option.requestJson)
        val rpId = requestJson.getString("rpId").trim().lowercase()
        val challenge = requestJson.getString("challenge")
        val origin = resolveOrigin(callingAppInfo, rpId)
        val androidPackageName = if (callingAppInfo.isOriginPopulated()) null else callingAppInfo.packageName

        val client = JiveConvexClient()
        val accessToken = client.requestOrganizationAccessToken(
          serverUrl = serverUrl,
          sessionToken = sessionToken,
          organization = org.name,
        )

        val resolvedCredentialId = knownCredentialId ?: run {
          val found = client.lookupPasskey(
            orgConvexUrl = org.convexUrl,
            accessToken = accessToken,
            rpId = rpId,
          ) ?: throw IllegalStateException("No passkey found for $rpId in ${org.displayName}")

          val userHandle = JiveWebAuthn.organizationUserHandle(org.name)
          store.upsertPasskey(
            CachedPasskey(
              organization = org.name,
              displayName = org.displayName,
              rpId = rpId,
              credentialId = found.credentialId,
              publicKeySpki = found.publicKeySpki,
              userHandle = JiveWebAuthn.base64UrlEncode(userHandle),
              recordIdentifier = "${org.name}:${found.credentialId}",
            ),
          )
          found.credentialId
        }

        val clientDataJson = JiveWebAuthn.buildClientDataJson(
          kind = "get",
          challengeBase64Url = challenge,
          origin = origin,
          androidPackageName = androidPackageName,
        )
        val clientDataHash = option.clientDataHash ?: JiveWebAuthn.sha256(clientDataJson)
        val authData = JiveWebAuthn.buildAssertionAuthenticatorData(rpId)
        val signedBytes = JiveWebAuthn.concat(authData, clientDataHash)

        val rawSignature = client.signPasskeyAssertion(
          orgConvexUrl = org.convexUrl,
          accessToken = accessToken,
          rpId = rpId,
          credentialId = resolvedCredentialId,
          signedBytes = signedBytes,
        )
        val derSignature = JiveWebAuthn.rawEcdsaToDer(rawSignature)
        val userHandle = JiveWebAuthn.organizationUserHandle(org.name)

        val responseJson = JiveWebAuthn.buildGetResponseJson(
          credentialIdBase64Url = resolvedCredentialId,
          clientDataJson = clientDataJson,
          authenticatorData = authData,
          signatureDer = derSignature,
          userHandle = userHandle,
        )

        val resultIntent = Intent()
        PendingIntentHandler.setGetCredentialResponse(
          resultIntent,
          GetCredentialResponse(PublicKeyCredential(responseJson)),
        )
        runOnUiThread {
          setResult(RESULT_OK, resultIntent)
          finish()
        }
      } catch (error: Exception) {
        failGet(GetCredentialUnknownException(error.message ?: "Passkey assertion failed"))
      }
    }
  }

  private fun resolveOrigin(callingAppInfo: CallingAppInfo, rpId: String): String {
    if (callingAppInfo.isOriginPopulated()) {
      val allowedOrigin = runCatching { callingAppInfo.getOrigin(PRIVILEGED_BROWSER_ALLOWLIST) }.getOrNull()
      if (!allowedOrigin.isNullOrEmpty()) return allowedOrigin.trimEnd('/')
      return "https://$rpId"
    }
    val signingInfo = callingAppInfo.signingInfo
    val signatures = if (signingInfo.hasMultipleSigners()) {
      signingInfo.apkContentsSigners
    } else {
      signingInfo.signingCertificateHistory
    }
    val cert = signatures?.firstOrNull()?.toByteArray()
    return if (cert != null) JiveWebAuthn.androidApkKeyHashOrigin(cert) else "https://$rpId"
  }

  private fun showOrganizationPicker(
    title: String,
    orgs: List<CachedOrganization>,
    onSelected: (CachedOrganization) -> Unit,
    onCancelled: () -> Unit,
  ) {
    val labels = orgs.map { it.displayName }.toTypedArray()
    AlertDialog.Builder(this)
      .setTitle(title)
      .setItems(labels) { _, which -> onSelected(orgs[which]) }
      .setNegativeButton("Cancel") { _, _ -> onCancelled() }
      .setOnCancelListener { onCancelled() }
      .show()
  }

  private fun failCreate(exception: androidx.credentials.exceptions.CreateCredentialException) {
    val resultIntent = Intent()
    PendingIntentHandler.setCreateCredentialException(resultIntent, exception)
    runOnUiThread {
      setResult(RESULT_OK, resultIntent)
      finish()
    }
  }

  private fun failGet(exception: androidx.credentials.exceptions.GetCredentialException) {
    val resultIntent = Intent()
    PendingIntentHandler.setGetCredentialException(resultIntent, exception)
    runOnUiThread {
      setResult(RESULT_OK, resultIntent)
      finish()
    }
  }

  companion object {
    const val EXTRA_MODE = "sh.jive.passkeyprovider.EXTRA_MODE"
    const val EXTRA_ORG_NAME = "sh.jive.passkeyprovider.EXTRA_ORG_NAME"
    const val EXTRA_CREDENTIAL_ID = "sh.jive.passkeyprovider.EXTRA_CREDENTIAL_ID"
    const val MODE_CREATE = "create"
    const val MODE_GET = "get"

    // Standard Android Credential Manager privileged browser allowlist for common Android browsers.
    private const val PRIVILEGED_BROWSER_ALLOWLIST = """
      {
        "apps": [
          {
            "type": "android",
            "info": {
              "package_name": "com.android.chrome",
              "signatures": [
                { "build": "release", "cert_fingerprint_sha256": "F0:FD:6C:5B:41:0F:25:CB:25:C3:B5:33:46:C8:97:2F:AE:30:F8:EE:74:11:DF:91:04:80:AD:6B:2D:60:DB:83" }
              ]
            }
          },
          {
            "type": "android",
            "info": {
              "package_name": "com.chrome.beta",
              "signatures": [
                { "build": "release", "cert_fingerprint_sha256": "DA:63:3D:34:2F:C2:6C:3F:34:C9:7C:8D:24:D9:1F:4E:0C:E7:2F:27:DF:54:8A:E6:AA:6E:5E:41:7B:C4:F0:68" }
              ]
            }
          },
          {
            "type": "android",
            "info": {
              "package_name": "org.mozilla.firefox",
              "signatures": [
                { "build": "release", "cert_fingerprint_sha256": "A7:8B:62:A5:16:5B:44:94:B2:FE:AD:9E:76:A2:80:D2:2D:93:7F:EE:62:51:AE:CE:59:94:46:B2:EA:31:9B:04" }
              ]
            }
          },
          {
            "type": "android",
            "info": {
              "package_name": "com.brave.browser",
              "signatures": [
                { "build": "release", "cert_fingerprint_sha256": "9C:2D:B7:05:13:51:5F:DB:BB:FC:58:5B:3E:DF:3D:79:74:A2:E6:FD:04:4D:97:BD:7E:95:98:C5:9B:C8:E1:AE" }
              ]
            }
          },
          {
            "type": "android",
            "info": {
              "package_name": "com.microsoft.emmx",
              "signatures": [
                { "build": "release", "cert_fingerprint_sha256": "EB:4D:82:CA:AC:26:B9:46:55:B5:5B:76:5C:EA:53:48:66:79:66:A1:C3:48:E6:B5:4E:3E:40:26:C6:A8:1C:78" }
              ]
            }
          }
        ]
      }
    """
  }
}
